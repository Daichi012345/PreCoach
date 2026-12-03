import cv2
import mediapipe as mp
import numpy as np
from PIL import Image, ImageDraw, ImageFont

from pathlib import Path
from collections import Counter
from math import ceil, isfinite
from time import perf_counter
from mediapipe.tasks import python
from mediapipe.tasks.python import vision


# このPythonファイルと同じフォルダにあるモデルを読み込む
BASE_DIR = Path(__file__).resolve().parent
FACE_MODEL = BASE_DIR / "face_landmarker.task"
POSE_MODEL = BASE_DIR / "pose_landmarker_lite.task"



# OpenCV標準フォントは日本語に対応していないため、Pillowで日本語を描画する
TEXT_ITEMS = []

def queue_text(frame, text, org, font_face, font_scale, color, thickness):
    """画面に表示する文字を記録し、フレーム末尾でまとめて描画する。"""
    TEXT_ITEMS.append((str(text), org, font_scale, color, thickness))


def draw_queued_text(frame):
    """記録した文字を日本語対応フォントでまとめて描画する。"""
    image = Image.fromarray(cv2.cvtColor(frame, cv2.COLOR_BGR2RGB))
    draw = ImageDraw.Draw(image)

    font_path_candidates = [
        "C:/Windows/Fonts/meiryo.ttc",
        "C:/Windows/Fonts/YuGothM.ttc",
        "C:/Windows/Fonts/msgothic.ttc",
    ]
    font_path = next((p for p in font_path_candidates if Path(p).exists()), None)

    for text, org, font_scale, color, thickness in TEXT_ITEMS:
        font_size = max(14, int(font_scale * 30))
        try:
            font = ImageFont.truetype(font_path, font_size) if font_path else ImageFont.load_default()
        except OSError:
            font = ImageFont.load_default()

        x, y = org
        # OpenCVはBGR、PillowはRGB
        rgb_color = (color[2], color[1], color[0])
        draw.text((x, y), text, font=font, fill=rgb_color, stroke_width=max(0, thickness - 1))

    TEXT_ITEMS.clear()
    return cv2.cvtColor(np.array(image), cv2.COLOR_RGB2BGR)


def estimate_face_direction(face_landmarks):
    """
    顔の特徴点から顔の向きを簡易判定する。
    戻り値：正面／左／右／判定不能
    """

    nose = face_landmarks[1]
    left_side = face_landmarks[234]
    right_side = face_landmarks[454]

    face_width = right_side.x - left_side.x

    if abs(face_width) < 0.0001:
        return "判定不能"

    face_center_x = (left_side.x + right_side.x) / 2
    nose_offset = (nose.x - face_center_x) / face_width

    if nose_offset < -0.08:
        return "左"
    elif nose_offset > 0.08:
        return "右"
    else:
        return "正面"


def estimate_face_angles(face_landmarks, image_width, image_height):
    """
    顔の特徴点から頭部の回転角度を推定する。
    戻り値: yaw / pitch / roll（度数法）

    注意:
    3D顔モデルを使った概算値。
    カメラ条件や個人差による誤差がある。
    """

    landmark_indices = [1, 152, 33, 263, 61, 291]

    image_points = np.array(
        [
            [
                face_landmarks[index].x * image_width,
                face_landmarks[index].y * image_height
            ]
            for index in landmark_indices
        ],
        dtype=np.float64
    )

    # 3D顔モデル上の対応点（概算）
    model_points = np.array(
        [
            (0.0, 0.0, 0.0),          # 鼻先
            (0.0, -63.6, -12.5),      # あご
            (-43.3, 32.7, -26.0),     # 目の外側
            (43.3, 32.7, -26.0),
            (-28.9, -28.9, -24.1),    # 口の端
            (28.9, -28.9, -24.1)
        ],
        dtype=np.float64
    )

    focal_length = image_width
    center = (image_width / 2, image_height / 2)

    camera_matrix = np.array(
        [
            [focal_length, 0, center[0]],
            [0, focal_length, center[1]],
            [0, 0, 1]
        ],
        dtype=np.float64
    )

    distortion_coefficients = np.zeros((4, 1), dtype=np.float64)

    success, rotation_vector, _ = cv2.solvePnP(
        model_points,
        image_points,
        camera_matrix,
        distortion_coefficients,
        flags=cv2.SOLVEPNP_ITERATIVE
    )

    if not success:
        return None

    rotation_matrix, _ = cv2.Rodrigues(rotation_vector)

    angles = cv2.RQDecomp3x3(rotation_matrix)[0]

    pitch, yaw, roll = angles

    return {
        "yaw": float(yaw),
        "pitch": float(pitch),
        "roll": float(roll)
    }


def analyze_video(video_path: str) -> dict[str, int | float | dict[str, float]]:
    if not FACE_MODEL.exists():
        raise FileNotFoundError(f"顔検出モデルが見つかりません: {FACE_MODEL}")
    if not POSE_MODEL.exists():
        raise FileNotFoundError(f"姿勢検出モデルが見つかりません: {POSE_MODEL}")

    face_options = vision.FaceLandmarkerOptions(
        base_options=python.BaseOptions(model_asset_path=str(FACE_MODEL)),
        running_mode=vision.RunningMode.VIDEO,
        num_faces=1,
    )
    pose_options = vision.PoseLandmarkerOptions(
        base_options=python.BaseOptions(model_asset_path=str(POSE_MODEL)),
        running_mode=vision.RunningMode.VIDEO,
        num_poses=1
    )

    cap = cv2.VideoCapture(str(video_path))
    if not cap.isOpened():
        cap.release()
        raise ValueError("動画ファイルを開けませんでした。")

    fps = cap.get(cv2.CAP_PROP_FPS)
    if not isfinite(fps) or fps <= 0:
        fps = 30.0
    total_frames = cap.get(cv2.CAP_PROP_FRAME_COUNT)
    sample_interval = max(
        1,
        round(fps),
        ceil(total_frames / 600) if isfinite(total_frames) and total_frames > 0 else 1,
    )

    direction_counts: Counter[str] = Counter()
    face_not_detected_count = 0
    pose_detected_count = 0
    frame_count = 0
    frame_index = 0
    start_time = perf_counter()

    try:
        with (
            vision.FaceLandmarker.create_from_options(face_options) as face_detector,
            vision.PoseLandmarker.create_from_options(pose_options) as pose_detector,
        ):
            while True:
                success, frame = cap.read()
                if not success:
                    break

                current_frame_index = frame_index
                frame_index += 1
                if current_frame_index % sample_interval != 0:
                    continue

                rgb_frame = cv2.cvtColor(frame, cv2.COLOR_BGR2RGB)
                mp_image = mp.Image(
                    image_format=mp.ImageFormat.SRGB,
                    data=rgb_frame,
                )
                timestamp_ms = int(current_frame_index / fps * 1000)
                face_result = face_detector.detect_for_video(mp_image, timestamp_ms)
                pose_result = pose_detector.detect_for_video(mp_image, timestamp_ms)

                if face_result.face_landmarks:
                    direction = estimate_face_direction(face_result.face_landmarks[0])
                    direction_counts[direction] += 1
                else:
                    face_not_detected_count += 1

                if pose_result.pose_landmarks:
                    pose_detected_count += 1
                frame_count += 1
    finally:
        cap.release()

    if frame_count == 0:
        raise ValueError("動画から解析可能なフレームを取得できませんでした。")

    face_detected_count = sum(direction_counts.values())
    direction_percentages = {
        direction: round(
            direction_counts[direction] * 100 / face_detected_count
            if face_detected_count
            else 0.0,
            1,
        )
        for direction in ["正面", "左", "右", "判定不能"]
    }

    return {
        "analysis_time_seconds": round(perf_counter() - start_time, 2),
        "frame_count": frame_count,
        "face_detected_count": face_detected_count,
        "face_not_detected_count": face_not_detected_count,
        "face_detection_rate_percent": round(face_detected_count * 100 / frame_count, 1),
        "pose_detected_count": pose_detected_count,
        "pose_not_detected_count": frame_count - pose_detected_count,
        "pose_detection_rate_percent": round(pose_detected_count * 100 / frame_count, 1),
        "direction_percentages": direction_percentages,
    }


