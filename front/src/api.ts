const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL ||
  window.location.origin
const tokenStorageKey = 'precoach-token'

export type User = {
  name: string
  organization: string
  email: string
}

export type Practice = {
  id: number
  date: string
  title: string
  duration: number
  score: number | null
  feedback: string | null
  video_metrics: VideoMetrics | null
}

export type VideoMetrics = {
  analysis_time_seconds: number
  frame_count: number
  face_detected_count: number
  face_not_detected_count: number
  face_detection_rate_percent: number
  pose_detected_count: number
  pose_not_detected_count: number
  pose_detection_rate_percent: number
  direction_percentages: Record<string, number>
}

export type VoiceMetrics = {
  spoken_character_count: number
  speech_duration_seconds: number
  speaking_rate_characters_per_minute: number
  estimated_silence_seconds: number
  estimated_silence_ratio_percent: number
  long_pause_count: number
  filler_count: number
  filler_per_minute: number
  repeated_phrase_count: number
}

export type Transcription = {
  transcript: string
  language: string
  duration_seconds: number
  voice_metrics: VoiceMetrics
  segments: Array<{
    start: number
    end: number
    text: string
  }>
}

export function getToken() {
  return window.localStorage.getItem(tokenStorageKey)
}

export function saveToken(token: string) {
  window.localStorage.setItem(tokenStorageKey, token)
}

export function clearToken() {
  window.localStorage.removeItem(tokenStorageKey)
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  headers.set('Content-Type', 'application/json')
  const token = getToken()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers })
  } catch (error) {
    throw new Error(
      `APIに接続できません。バックエンドが起動しているか確認してください（${API_BASE_URL}）`,
      { cause: error },
    )
  }

  const contentType = response.headers.get('content-type') || ''
  const body = contentType.includes('application/json')
    ? ((await response.json()) as T | { detail?: string })
    : undefined
  if (!response.ok) {
    throw new Error(
      typeof body === 'object' && body !== null && 'detail' in body
        ? body.detail || '通信に失敗しました'
        : '通信に失敗しました',
    )
  }
  return body as T
}

export function register(data: {
  name: string
  organization: string
  email: string
  password: string
}) {
  return request<{ token: string; user: User }>('/api/auth/register', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function login(data: { email: string; password: string }) {
  return request<{ token: string; user: User }>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}

export function getCurrentUser() {
  return request<User>('/api/me')
}

export function getPractices() {
  return request<Practice[]>('/api/practices')
}

export async function transcribeAudio(audio: Blob) {
  const formData = new FormData()
  const extension = audio.type.includes('mp4') ? 'm4a' : 'webm'
  formData.append('audio', audio, `practice.${extension}`)

  const headers = new Headers()
  const token = getToken()
  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  let response: Response
  try {
    response = await fetch(`${API_BASE_URL}/api/transcribe`, {
      method: 'POST',
      headers,
      body: formData,
    })
  } catch (error) {
    throw new Error(
      `音声認識APIに接続できません。バックエンドが起動しているか確認してください（${API_BASE_URL}）`,
      { cause: error },
    )
  }

  const contentType = response.headers.get('content-type') || ''
  const body = contentType.includes('application/json')
    ? ((await response.json()) as Transcription | { detail?: string })
    : undefined
  if (!response.ok) {
    throw new Error(
      typeof body === 'object' && body !== null && 'detail' in body
        ? body.detail || '音声認識に失敗しました'
        : '音声認識に失敗しました',
    )
  }
  return body as Transcription
}

export async function analyzeContent(data: {
  transcript: string
  title?: string
  duration_seconds?: number
  voice_metrics?: VoiceMetrics
  video_metrics?: VideoMetrics
}) {
  return request<{
    id: number
    model: string
    transcript: string
    score: number
    feedback: string
    video_metrics: VideoMetrics | null
  }>('/api/analyze-content', {
    method: 'POST',
    body: JSON.stringify(data),
  })
}
export async function uploadVideo(video: Blob) {
  const formData = new FormData()

  const extension = video.type.includes('mp4') ? 'mp4' : 'webm'
  formData.append('video', video, `practice.${extension}`)

  const headers = new Headers()
  const token = getToken()

  if (token) {
    headers.set('Authorization', `Bearer ${token}`)
  }

  let response: Response

  try {
    response = await fetch(`${API_BASE_URL}/api/upload-video`, {
      method: 'POST',
      headers,
      body: formData,
    })
  } catch (error) {
    throw new Error(
      `動画アップロードAPIに接続できません。バックエンドが起動しているか確認してください（${API_BASE_URL}）`,
      { cause: error },
    )
  }

  const contentType = response.headers.get('content-type') || ''
  const body = contentType.includes('application/json')
    ? await response.json()
    : undefined

  if (!response.ok) {
    throw new Error(
      typeof body === 'object' && body !== null && 'detail' in body
        ? body.detail || '動画アップロードに失敗しました'
        : '動画アップロードに失敗しました',
    )
  }

  return body as {
    message: string
    filename: string
    content_type: string
    size: number
    video_metrics: VideoMetrics
  }
}
