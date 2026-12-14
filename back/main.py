import hashlib
import hmac
import logging
import os
import secrets
import tempfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from fastapi import Depends, FastAPI, File, Header, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field
from sqlalchemy import JSON, DateTime, ForeignKey, Integer, String, Text, create_engine, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, relationship, selectinload, sessionmaker
from starlette.concurrency import run_in_threadpool

from evaluation import parse_evaluation_response
from rag import retrieve_guidance
from transcription import transcribe_audio_file
from video_analysis import analyze_video

DATABASE_URL = os.getenv(
    "DATABASE_URL",
    "postgresql+psycopg://precoach_user:admin@localhost:5432/precoach",
)
engine = create_engine(DATABASE_URL, pool_pre_ping=True)
SessionLocal = sessionmaker(bind=engine, expire_on_commit=False)


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(primary_key=True)
    name: Mapped[str] = mapped_column(String(100))
    organization: Mapped[str] = mapped_column(String(200))
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(256))
    auth_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    practices: Mapped[list["Practice"]] = relationship(back_populates="user")


class Practice(Base):
    __tablename__ = "practices"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id"), index=True)
    title: Mapped[str] = mapped_column(String(200))
    duration_seconds: Mapped[int] = mapped_column(Integer)
    score: Mapped[int | None] = mapped_column(Integer, nullable=True)
    feedback: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc), index=True
    )
    user: Mapped[User] = relationship(back_populates="practices")
    video_analysis: Mapped["PracticeVideoAnalysis | None"] = relationship(
        back_populates="practice",
        cascade="all, delete-orphan",
        uselist=False,
    )


class PracticeVideoAnalysis(Base):
    __tablename__ = "practice_video_analyses"

    practice_id: Mapped[int] = mapped_column(
        ForeignKey("practices.id", ondelete="CASCADE"),
        primary_key=True,
    )
    metrics: Mapped[dict[str, Any]] = mapped_column(JSON)
    practice: Mapped[Practice] = relationship(back_populates="video_analysis")


Base.metadata.create_all(engine)
app = FastAPI()
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:5173").split(","),
    allow_origin_regex=os.getenv(
        "CORS_ORIGIN_REGEX",
        r"https?://(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[0-1])\.\d+\.\d+)(:\d+)?",
    ),
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)
OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
OLLAMA_EMBEDDING_MODEL = os.getenv("OLLAMA_EMBEDDING_MODEL", "nomic-embed-text")
KNOWLEDGE_DIR = Path(
    os.getenv("RAG_KNOWLEDGE_DIR", str(Path(__file__).parent / "knowledge"))
)
RAG_TOP_K = int(os.getenv("RAG_TOP_K", "3"))
RAG_MAX_CONTEXT_CHARS = int(os.getenv("RAG_MAX_CONTEXT_CHARS", "3000"))
logger = logging.getLogger(__name__)
MAX_AUDIO_SIZE = 50 * 1024 * 1024

MAX_VIDEO_SIZE = 200 * 1024 * 1024

SUPPORTED_VIDEO_TYPES = {
    "video/webm": ".webm",
    "video/mp4": ".mp4",
    "video/quicktime": ".mov",
}

SUPPORTED_AUDIO_TYPES = {
    "audio/mp4": ".m4a",
    "audio/mpeg": ".mp3",
    "audio/mpga": ".mpga",
    "audio/ogg": ".ogg",
    "audio/wav": ".wav",
    "audio/webm": ".webm",
    "audio/x-m4a": ".m4a",
    "audio/x-wav": ".wav",
}


class RegisterRequest(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    organization: str = Field(min_length=1, max_length=200)
    email: str = Field(min_length=3, max_length=320)
    password: str = Field(min_length=4, max_length=128)


class LoginRequest(BaseModel):
    email: str
    password: str


class VoiceMetrics(BaseModel):
    spoken_character_count: int = Field(ge=0)
    speech_duration_seconds: float = Field(ge=0)
    speaking_rate_characters_per_minute: float = Field(ge=0)
    estimated_silence_seconds: float = Field(ge=0)
    estimated_silence_ratio_percent: float = Field(ge=0, le=100)
    long_pause_count: int = Field(ge=0)
    filler_count: int = Field(ge=0)
    filler_per_minute: float = Field(ge=0)
    repeated_phrase_count: int = Field(ge=0)


class VideoMetrics(BaseModel):
    analysis_time_seconds: float = Field(ge=0)
    frame_count: int = Field(ge=0)
    face_detected_count: int = Field(ge=0)
    face_not_detected_count: int = Field(ge=0)
    face_detection_rate_percent: float = Field(ge=0, le=100)
    pose_detected_count: int = Field(ge=0)
    pose_not_detected_count: int = Field(ge=0)
    pose_detection_rate_percent: float = Field(ge=0, le=100)
    direction_percentages: dict[str, float]


class PresentationRequest(BaseModel):
    transcript: str
    title: str = Field(default="練習", max_length=200)
    duration_seconds: int = Field(default=0, ge=0)
    voice_metrics: VoiceMetrics | None = None
    video_metrics: VideoMetrics | None = None


class TranscriptionSegment(BaseModel):
    start: float
    end: float
    text: str


class TranscriptionResponse(BaseModel):
    transcript: str
    language: str
    duration_seconds: float
    segments: list[TranscriptionSegment]
    voice_metrics: VoiceMetrics


def hash_password(password: str, salt: bytes | None = None) -> str:
    salt = salt or secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), salt, 600_000)
    return f"{salt.hex()}${digest.hex()}"


def verify_password(password: str, stored_hash: str) -> bool:
    try:
        salt_hex, digest_hex = stored_hash.split("$", 1)
        expected = hashlib.pbkdf2_hmac(
            "sha256", password.encode(), bytes.fromhex(salt_hex), 600_000
        ).hex()
    except (ValueError, TypeError):
        return False
    return hmac.compare_digest(expected, digest_hex)


def token_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_token(user: User, db: Session) -> str:
    token = secrets.token_urlsafe(32)
    user.auth_token_hash = token_hash(token)
    db.commit()
    return token


def current_user(authorization: str | None = Header(default=None)) -> User:
    if not authorization or not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="ログインが必要です")
    with SessionLocal() as db:
        user = db.scalar(
            select(User).where(User.auth_token_hash == token_hash(authorization[7:]))
        )
        if user is None:
            raise HTTPException(status_code=401, detail="ログインの有効期限が切れています")
        return user


@app.on_event("startup")
def verify_database_connection() -> None:
    with engine.connect() as connection:
        connection.exec_driver_sql("SELECT 1")


@app.get("/")
def root():
    return {"message": "PreCoach API is running"}


@app.post("/api/auth/register")
def register(data: RegisterRequest):
    email = data.email.strip().lower()
    name = data.name.strip()
    organization = data.organization.strip()
    if not name or not organization or not email:
        raise HTTPException(status_code=422, detail="入力内容を確認してください")
    with SessionLocal() as db:
        if db.scalar(select(User).where(User.email == email)) is not None:
            raise HTTPException(status_code=409, detail="このメールアドレスは既に登録されています")
        user = User(
            name=name,
            organization=organization,
            email=email,
            password_hash=hash_password(data.password),
        )
        db.add(user)
        try:
            db.flush()
            token = issue_token(user, db)
        except IntegrityError as exc:
            db.rollback()
            raise HTTPException(
                status_code=409, detail="このメールアドレスは既に登録されています"
            ) from exc
        return {
            "token": token,
            "user": {"name": user.name, "organization": user.organization, "email": user.email},
        }


@app.post("/api/auth/login")
def login(data: LoginRequest):
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == data.email.strip().lower()))
        if user is None or not verify_password(data.password, user.password_hash):
            raise HTTPException(
                status_code=401,
                detail="メールアドレスまたはパスワードが正しくありません",
            )
        token = issue_token(user, db)
        return {
            "token": token,
            "user": {"name": user.name, "organization": user.organization, "email": user.email},
        }


@app.get("/api/me")
def me(user: User = Depends(current_user)):
    return {"name": user.name, "organization": user.organization, "email": user.email}


@app.get("/api/practices")
def list_practices(user: User = Depends(current_user)):
    with SessionLocal() as db:
        practices = db.scalars(
            select(Practice)
            .where(Practice.user_id == user.id)
            .options(selectinload(Practice.video_analysis))
            .order_by(Practice.created_at.desc())
        ).all()
        return [
            {
                "id": practice.id,
                "date": practice.created_at.isoformat(),
                "title": practice.title,
                "duration": practice.duration_seconds,
                "score": practice.score,
                "feedback": practice.feedback,
                "video_metrics": (
                    practice.video_analysis.metrics
                    if practice.video_analysis is not None
                    else None
                ),
            }
            for practice in practices
        ]


@app.post("/api/transcribe", response_model=TranscriptionResponse)
async def transcribe(
    audio: UploadFile = File(...),
    user: User = Depends(current_user),
):
    content_type = (audio.content_type or "").split(";", maxsplit=1)[0].strip().lower()
    extension = SUPPORTED_AUDIO_TYPES.get(content_type)
    if extension is None:
        raise HTTPException(status_code=415, detail="対応していない音声形式です")

    content = await audio.read(MAX_AUDIO_SIZE + 1)
    if not content:
        raise HTTPException(status_code=400, detail="音声ファイルが空です")
    if len(content) > MAX_AUDIO_SIZE:
        raise HTTPException(status_code=413, detail="音声ファイルは50MB以下にしてください")

    temporary_path: str | None = None
    try:
        with tempfile.NamedTemporaryFile(suffix=extension, delete=False) as temporary_file:
            temporary_file.write(content)
            temporary_path = temporary_file.name

        result = await run_in_threadpool(transcribe_audio_file, temporary_path)
    finally:
        if temporary_path is not None:
            Path(temporary_path).unlink(missing_ok=True)
        await audio.close()

    return result

@app.post("/api/upload-video")
async def upload_video(
    video: UploadFile = File(...),
    user: User = Depends(current_user),
):
    content_type = (video.content_type or "").split(";", maxsplit=1)[0].strip().lower()
    extension = SUPPORTED_VIDEO_TYPES.get(content_type)

    if extension is None:
        raise HTTPException(
            status_code=415,
            detail="対応していない動画形式です",
        )

    content = await video.read(MAX_VIDEO_SIZE + 1)

    if not content:
        raise HTTPException(
            status_code=400,
            detail="動画ファイルが空です",
        )

    if len(content) > MAX_VIDEO_SIZE:
        raise HTTPException(
            status_code=413,
            detail="動画ファイルは200MB以下にしてください",
        )

    temporary_path = None

    try:
        with tempfile.NamedTemporaryFile(
            suffix=extension,
            delete=False,
        ) as temporary_file:
            temporary_file.write(content)
            temporary_path = temporary_file.name

        video_metrics = await run_in_threadpool(analyze_video, temporary_path)

        return {
            "message": "動画を分析しました",
            "filename": video.filename,
            "content_type": content_type,
            "size": len(content),
            "video_metrics": video_metrics,
        }
    except FileNotFoundError as exc:
        logger.error("Video analysis model assets are missing: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="動画分析モデルを読み込めませんでした",
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail="動画を解析できません。動画ファイルを確認してください",
        ) from exc

    finally:
        if temporary_path is not None:
            Path(temporary_path).unlink(missing_ok=True)

        await video.close()

        

@app.post("/api/analyze-content")
async def analyze_content(
    data: PresentationRequest,
    user: User = Depends(current_user),
):
    if not data.transcript.strip():
        raise HTTPException(status_code=400, detail="文字起こし結果が空です")
    metrics_prompt = ""
    if data.voice_metrics is not None:
        metrics = data.voice_metrics
        metrics_prompt = f"""音声指標（自動推定値）：
- 発話中の話速：{metrics.speaking_rate_characters_per_minute}文字/分
- 推定沈黙割合：{metrics.estimated_silence_ratio_percent}%、1秒以上の間：{metrics.long_pause_count}回
- フィラー候補：{metrics.filler_count}回（{metrics.filler_per_minute}回/分）
- 繰り返し表現候補：{metrics.repeated_phrase_count}箇所
"""
    video_metrics_prompt = ""
    if data.video_metrics is not None:
        metrics = data.video_metrics
        directions = "、".join(
            f"{direction}{percentage}%"
            for direction, percentage in metrics.direction_percentages.items()
        )
        video_metrics_prompt = f"""動画指標（自動推定値。発表内容の総合スコアには含めず、助言の参考にしてください）：
- 顔検出率：{metrics.face_detection_rate_percent}%
- 姿勢ランドマーク検出率：{metrics.pose_detection_rate_percent}%
- 顔の向き（顔を検出したフレーム内）：{directions}
"""
    try:
        guidance = await run_in_threadpool(
            retrieve_guidance,
            data.transcript,
            KNOWLEDGE_DIR,
            ollama_url=OLLAMA_URL,
            embedding_model=OLLAMA_EMBEDDING_MODEL,
            top_k=RAG_TOP_K,
            max_context_chars=RAG_MAX_CONTEXT_CHARS,
        )
    except (httpx.HTTPError, KeyError, ValueError) as exc:
        logger.error("Failed to retrieve RAG guidance: %s", exc)
        raise HTTPException(
            status_code=503,
            detail="Embeddingモデルによる資料検索に失敗しました",
        ) from exc

    retrieved_context = guidance or "関連する評価資料はありません。一般的な基準で評価してください。"
    prompt = f"""あなたはプレゼン指導AIです。
以下の評価資料を参考にしてください。資料にない内容を事実として扱わず、発表内容を最優先してください。
--- 評価資料 ---
{retrieved_context}
--- 評価資料ここまで ---
採点対象は発表内容のみです。以下の4項目をそれぞれ独立して0〜25点で採点し、合計をscoreにしてください。
1. 主張と目的：結論・主張が早い段階で示され、発表の目的が伝わる
2. 根拠と具体性：主張に関連する具体例・根拠・数値で説明されている
3. 構成と分かりやすさ：話の順序が自然で、聞き手が要点を追える
4. まとめ：結論や要点が振り返られ、必要に応じて次の行動が示されている
各項目は次の目安で採点してください。
- 0点：文字起こしから評価できる内容が確認できない
- 1〜5点：内容がほぼ示されていない、または不明瞭
- 6〜10点：一部示されているが、説明不足や大きな飛躍がある
- 11〜15点：基本は伝わるが、具体性・構成・説明に不足がある
- 16〜20点：明確でおおむね十分だが、改善できる点が残る
- 21〜25点：明確かつ具体的で、聞き手に伝わる形に十分整っている
採点前に各項目の点数を決め、その合計だけをscoreとして返してください。全項目を同じ点数に寄せず、根拠に応じて差をつけてください。
文字起こしで確認できる発言を根拠にし、発表内容にない情報や聞き手像を推測して加点・減点しないでください。短さだけを理由に減点せず、内容が不明瞭な場合は高得点にしないでください。
音声・動画の自動推定指標は総合スコアに含めず、改善アドバイスの参考情報としてのみ扱ってください。
返答は必ずJSONオブジェクト1つにし、次の形式にしてください。
{{"score": 0から100までの整数, "feedback": "日本語の評価文"}}
feedbackは次の見出しを含めて150文字以内にしてください。
【良かった点】
発表内容中の具体的な根拠を挙げて1文で回答
【改善点】
発表内容から確認できる不足を1つ選び、改善方法と合わせて1文で回答。音声・動画指標は総合点の理由にせず、内容の改善に役立つ場合のみ参考にする
【次回のアドバイス】
実行できる具体的な練習方法を1つ、1文で回答してください。3項目全体で150文字以内にしてください。
音声指標は自動推定値であり、厳密な無音・言いよどみ判定ではありません。指標が示していない抑揚や声量は評価しないでください。
動画の姿勢ランドマーク検出率は姿勢の良し悪しを示しません。検出率と顔の向き以外は推測しないでください。
{metrics_prompt}
{video_metrics_prompt}
発表内容：
{data.transcript}"""
    try:
        async with httpx.AsyncClient(timeout=180) as client:
            response = await client.post(
                f"{OLLAMA_URL}/api/generate",
                json={
                    "model": "gemma3:4b",
                    "prompt": prompt,
                    "format": "json",
                    "stream": False,
                    "keep_alive": "30m",
                    "options": {"num_predict": 256, "temperature": 0.3},
                },
            )
            response.raise_for_status()
            evaluation = parse_evaluation_response(response.json()["response"])
    except httpx.TimeoutException as exc:
        logger.error("Ollama request timed out: %s", exc)
        raise HTTPException(status_code=504, detail="Ollamaの応答がタイムアウトしました") from exc
    except httpx.HTTPStatusError as exc:
        logger.error(
            "Ollama returned HTTP %s: %s",
            exc.response.status_code,
            exc.response.text,
        )
        raise HTTPException(status_code=503, detail="Ollamaとの通信に失敗しました") from exc
    except httpx.RequestError as exc:
        logger.error("Failed to connect to Ollama: %s", exc)
        raise HTTPException(status_code=503, detail="Ollamaとの通信に失敗しました") from exc
    except (KeyError, TypeError, ValueError) as exc:
        logger.error("Ollama returned an invalid evaluation response")
        raise HTTPException(
            status_code=502,
            detail="AI評価結果の形式が不正です。もう一度お試しください",
        ) from exc

    with SessionLocal() as db:
        practice = Practice(
            user_id=user.id,
            title=data.title.strip() or "練習",
            duration_seconds=data.duration_seconds,
            score=evaluation.score,
            feedback=evaluation.feedback,
            video_analysis=(
                PracticeVideoAnalysis(metrics=data.video_metrics.model_dump())
                if data.video_metrics is not None
                else None
            ),
        )
        db.add(practice)
        db.commit()
        db.refresh(practice)
        return {
            "id": practice.id,
            "model": "gemma3:4b",
            "transcript": data.transcript,
            "score": evaluation.score,
            "feedback": evaluation.feedback,
            "video_metrics": (
                data.video_metrics.model_dump()
                if data.video_metrics is not None
                else None
            ),
        }
