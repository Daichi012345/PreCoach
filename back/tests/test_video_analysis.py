import unittest
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import cv2
import numpy as np

from video_analysis import analyze_video, estimate_face_angles


def make_face_landmarks():
    landmarks = [SimpleNamespace(x=0.5, y=0.5, z=0.0) for _ in range(455)]
    landmarks[1].x = 0.5
    landmarks[234].x = 0.2
    landmarks[454].x = 0.8
    return landmarks


class AnalyzeVideoTests(unittest.TestCase):
    def test_returns_face_direction_and_detection_rates(self):
        frame = np.zeros((4, 4, 3), dtype=np.uint8)
        capture = MagicMock()
        capture.isOpened.return_value = True
        capture.get.side_effect = lambda prop: {
            cv2.CAP_PROP_FPS: 1.0,
            cv2.CAP_PROP_FRAME_COUNT: 2.0,
        }[prop]
        capture.read.side_effect = [(True, frame), (True, frame), (False, None)]

        face_detector = MagicMock()
        face_detector.detect_for_video.side_effect = [
            SimpleNamespace(
                face_landmarks=[make_face_landmarks()],
                face_blendshapes=[],
            ),
            SimpleNamespace(face_landmarks=[], face_blendshapes=[]),
        ]
        pose_detector = MagicMock()
        pose_detector.detect_for_video.side_effect = [
            SimpleNamespace(
                pose_landmarks=[[
                    SimpleNamespace(x=0.5, y=0.5, z=0.0) for _ in range(33)
                ]]
            ),
            SimpleNamespace(pose_landmarks=[]),
        ]
        face_context = MagicMock()
        face_context.__enter__.return_value = face_detector
        pose_context = MagicMock()
        pose_context.__enter__.return_value = pose_detector

        with (
            patch("video_analysis.FACE_MODEL") as face_model,
            patch("video_analysis.POSE_MODEL") as pose_model,
            patch("video_analysis.cv2.VideoCapture", return_value=capture),
            patch(
                "video_analysis.vision.FaceLandmarker.create_from_options",
                return_value=face_context,
            ),
            patch(
                "video_analysis.vision.PoseLandmarker.create_from_options",
                return_value=pose_context,
            ),
            patch(
                "video_analysis.estimate_face_angles",
                return_value={"yaw": 10.0, "pitch": 100.0, "roll": 100.0},
            ),
        ):
            face_model.exists.return_value = True
            pose_model.exists.return_value = True
            result = analyze_video("sample.webm")

        self.assertEqual(result["frame_count"], 2)
        self.assertEqual(result["face_detected_count"], 1)
        self.assertEqual(result["face_not_detected_count"], 1)
        self.assertEqual(result["face_detection_rate_percent"], 50.0)
        self.assertEqual(result["pose_detected_count"], 1)
        self.assertEqual(result["pose_not_detected_count"], 1)
        self.assertEqual(result["pose_detection_rate_percent"], 50.0)
        self.assertEqual(result["direction_percentages"]["正面"], 100.0)
        self.assertEqual(
            result["angle_statistics"]["yaw"],
            {"average": 10.0, "max": 10.0, "min": 10.0},
        )
        self.assertNotIn("pitch", result["angle_statistics"])
        capture.release.assert_called_once()

    def test_rejects_videos_without_readable_frames(self):
        capture = MagicMock()
        capture.isOpened.return_value = True
        capture.get.side_effect = lambda prop: {
            cv2.CAP_PROP_FPS: 1.0,
            cv2.CAP_PROP_FRAME_COUNT: 0.0,
        }[prop]
        capture.read.return_value = (False, None)
        face_context = MagicMock()
        pose_context = MagicMock()

        with (
            patch("video_analysis.FACE_MODEL") as face_model,
            patch("video_analysis.POSE_MODEL") as pose_model,
            patch("video_analysis.cv2.VideoCapture", return_value=capture),
            patch(
                "video_analysis.vision.FaceLandmarker.create_from_options",
                return_value=face_context,
            ),
            patch(
                "video_analysis.vision.PoseLandmarker.create_from_options",
                return_value=pose_context,
            ),
        ):
            face_model.exists.return_value = True
            pose_model.exists.return_value = True
            with self.assertRaises(ValueError):
                analyze_video("empty.webm")

        capture.release.assert_called_once()

    def test_estimate_face_angles_handles_degenerate_landmarks(self):
        self.assertIsNone(
            estimate_face_angles(make_face_landmarks(), image_width=4, image_height=4)
        )


if __name__ == "__main__":
    unittest.main()
