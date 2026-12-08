import { useEffect, useRef, useState } from 'react'
import { analyzeContent, transcribeAudio, uploadVideo, type VideoMetrics } from './api'
import {FaceLandmarker,FilesetResolver,} from '@mediapipe/tasks-vision'
import './PracticePage.css'
import './AnalysisLoadingPage.css'

const practiceSettingsStorageKey = 'precoach-practice-settings'
const allowedTargetMinutes = [3, 5, 10, 15, 20]

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainingSeconds = seconds % 60
  return `${String(minutes).padStart(2, '0')}:${String(remainingSeconds).padStart(2, '0')}`
}

// 顔の向きを判定する
function estimateFaceDirection(
  landmarks: { x: number; y: number; z: number }[],
) {
  const nose = landmarks[1]
  const leftSide = landmarks[234]
  const rightSide = landmarks[454]

  const faceWidth = rightSide.x - leftSide.x

  if (Math.abs(faceWidth) < 0.0001) {
    return '判定不能'
  }

  const faceCenterX = (leftSide.x + rightSide.x) / 2
  const noseOffset = (nose.x - faceCenterX) / faceWidth

  if (noseOffset < -0.2) {
    return '右'
  } else if (noseOffset > 0.2) {
    return '左'
  }

  return '正面'
}

function PracticePage() {
  const [presentationTitle] = useState(
    () =>
      window.localStorage.getItem(`${practiceSettingsStorageKey}-title`)?.trim() ||
      '卒業制作 中間発表',
  )
  const [targetMinutes] = useState(() => {
    const savedMinutes = Number(
      window.localStorage.getItem(`${practiceSettingsStorageKey}-minutes`),
    )
    return allowedTargetMinutes.includes(savedMinutes) ? savedMinutes : 5
  })
  const targetSeconds = targetMinutes * 60
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const [isFaceLandmarkerReady, setIsFaceLandmarkerReady] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [cameraStatus, setCameraStatus] = useState<'checking' | 'connected' | 'denied'>('checking')
  const [recordingError, setRecordingError] = useState('')
  const [audioBlob, setAudioBlob] = useState<Blob | null>(null)
  const [isVideoAnalyzing, setIsVideoAnalyzing] = useState(false)
  const [videoAnalysisError, setVideoAnalysisError] = useState('')
  const [videoMetrics, setVideoMetrics] = useState<VideoMetrics | null>(null)
  const [isTranscribing, setIsTranscribing] = useState(false)
  const [transcriptionError, setTranscriptionError] = useState('')
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [analysisError, setAnalysisError] = useState('')
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const faceLandmarkerRef = useRef<FaceLandmarker | null>(null)
const animationFrameRef = useRef<number | null>(null)

    // 音声録画用
    const recorderRef = useRef<MediaRecorder | null>(null)
    const audioChunksRef = useRef<Blob[]>([])

    // 動画録画用
    const videoRecorderRef = useRef<MediaRecorder | null>(null)
    const videoChunksRef = useRef<Blob[]>([])

    // 音声・動画の保存完了を管理
    const audioBlobRef = useRef<Blob | null>(null)
    const videoBlobRef = useRef<Blob | null>(null)

    // 解析の二重実行を防止
    const analysisStartedRef = useRef(false)
    useEffect(() => {
    let disposed = false

    async function initializeFaceLandmarker() {
      try {
        const vision = await FilesetResolver.forVisionTasks(
          '/wasm',
        )

        const faceLandmarker = await FaceLandmarker.createFromOptions(
          vision,
          {
            baseOptions: {
              modelAssetPath: '/models/face_landmarker.task',
              delegate: 'GPU',
            },
            runningMode: 'VIDEO',
            numFaces: 1,
            outputFaceBlendshapes: true,
          },
        )

        if (disposed) {
          faceLandmarker.close()
          return
        }

        faceLandmarkerRef.current = faceLandmarker
          setIsFaceLandmarkerReady(true)
        console.log('MediaPipe顔認識エンジンの初期化成功')
      } catch (error) {
        console.error('MediaPipe初期化エラー:', error)
      }
    }

    void initializeFaceLandmarker()

    return () => {
      disposed = true

      faceLandmarkerRef.current?.close()
      faceLandmarkerRef.current = null
    }
  }, [])

  useEffect(() => {
    let stream: MediaStream | undefined
    let disposed = false

    async function connectCamera() {
      if (!navigator.mediaDevices?.getUserMedia) {
        setCameraStatus('denied')
        setRecordingError('このブラウザではカメラとマイクを使用できません。')
        return
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true })
        if (disposed) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        if (videoRef.current) {
          videoRef.current.srcObject = stream
        }

        if (stream.getAudioTracks().length === 0) {
          throw new Error('マイクが見つかりません。マイクを接続してから再読み込みしてください。')
        }

        const mimeType = [
          'audio/webm;codecs=opus',
          'audio/webm',
          'audio/ogg;codecs=opus',
          'audio/mp4',
        ].find((candidate) => MediaRecorder.isTypeSupported(candidate))
        const audioStream = new MediaStream(stream.getAudioTracks())
        const recorder = new MediaRecorder(
          audioStream,
          mimeType ? { mimeType } : undefined,
        )
        audioChunksRef.current = []
        recorder.addEventListener('dataavailable', (event) => {
          if (event.data.size > 0) {
            audioChunksRef.current.push(event.data)
          }
        })

        recorder.addEventListener('stop', () => {
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        })

        audioChunksRef.current = []

        if (blob.size > 0) {
          setAudioBlob(blob)
          audioBlobRef.current = blob
          checkRecordingComplete()
        }

        setIsRecording(false)
        stream?.getAudioTracks().forEach((track) => track.stop())
      })


        recorder.addEventListener('error', () => {
          setRecordingError('録音中にエラーが発生しました。再読み込みしてやり直してください。')
          setIsRecording(false)
        })
        // 音声録画用MediaRecorderを保存
          recorderRef.current = recorder

          // 動画録画用のMediaStreamを作成
          const videoStream = new MediaStream(stream.getVideoTracks())

          // ブラウザが対応している動画形式を選択
          const videoMimeType = [
            'video/webm;codecs=vp8',
            'video/webm',
          ].find((candidate) => MediaRecorder.isTypeSupported(candidate))

          // 動画録画用MediaRecorderを作成
          const videoRecorder = new MediaRecorder(
            videoStream,
            videoMimeType ? { mimeType: videoMimeType } : undefined,
          )

          // 動画データを初期化
          videoChunksRef.current = []

          // 録画データを受け取る
          videoRecorder.addEventListener('dataavailable', (event) => {
            if (event.data.size > 0) {
              videoChunksRef.current.push(event.data)
            }
          })

          // 録画終了時に動画データをまとめる
          videoRecorder.addEventListener('stop', () => {
          const blob = new Blob(videoChunksRef.current, {
            type: videoRecorder.mimeType || 'video/webm',
          })

          videoChunksRef.current = []

          if (blob.size > 0) {
            videoBlobRef.current = blob
            checkRecordingComplete()
          }
        })

          // 動画録画用MediaRecorderを保存
          videoRecorderRef.current = videoRecorder

          // 音声・動画の録画を同時に開始
          recorder.start()
          videoRecorder.start()

          // 録画状態に変更
          setIsRecording(true)
          setCameraStatus('connected')
      } catch (error) {
        if (!disposed) {
          setCameraStatus('denied')
          setRecordingError(
            error instanceof Error
              ? error.message
              : 'カメラまたはマイクに接続できません。ブラウザの権限を確認してください。',
          )
        }
      }
    }

    void connectCamera()

    return () => {
      disposed = true
      const recorder = recorderRef.current
      if (recorder?.state === 'recording') {
        recorder.stop()
      }
      stream?.getTracks().forEach((track) => track.stop())
    }
  }, [])

  // リアルタイム顔検出・ランドマーク描画
useEffect(() => {
  if (!isFaceLandmarkerReady || cameraStatus !== 'connected') {
    return
  }

  const video = videoRef.current
  const canvas = canvasRef.current
  const faceLandmarker = faceLandmarkerRef.current

  if (!video || !canvas || !faceLandmarker) {
    return
  }

  const context = canvas.getContext('2d')

    if (!context) {
      return
    }

    const ctx: CanvasRenderingContext2D = context

  let animationId: number

  function detectFace() {
    if (
      video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
      video.videoWidth > 0 &&
      video.videoHeight > 0
    ) {
      // Canvasのサイズをカメラ映像に合わせる
      if (
        canvas.width !== video.videoWidth ||
        canvas.height !== video.videoHeight
      ) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }

      // 前のフレームの描画を消す
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      // 顔を検出
      const results = faceLandmarker.detectForVideo(
        video,
        performance.now(),
      )

      // 顔が検出された場合
  if (results.faceLandmarks.length > 0) {
    const landmarks = results.faceLandmarks[0]

    // 顔の向きを判定
    const direction = estimateFaceDirection(landmarks)

    // ランドマークを描画
    ctx.fillStyle = '#00ff00'

    for (const landmark of landmarks) {
      const x = landmark.x * canvas.width
      const y = landmark.y * canvas.height

      ctx.beginPath()
      ctx.arc(x, y, 1.5, 0, Math.PI * 2)
      ctx.fill()
    }

    // 顔の向きを表示（文字の反転を解除）
      ctx.save()
      ctx.translate(canvas.width, 0)
      ctx.scale(-1, 1)

      ctx.font = 'bold 24px sans-serif'
      ctx.fillStyle = '#00ff00'
      ctx.fillText(
        `顔の向き：${direction}`,
        canvas.width - 20 - ctx.measureText(`顔の向き：${direction}`).width,
        35,
      )

ctx.restore()
  } else {
  // 顔が検出されなかった場合（文字の反転を解除）
  const message = '顔を検出できません'

  ctx.save()
  ctx.translate(canvas.width, 0)
  ctx.scale(-1, 1)

  ctx.font = 'bold 24px sans-serif'
  ctx.fillStyle = '#ff0000'
  ctx.fillText(
    message,
    canvas.width - 20 - ctx.measureText(message).width,
    35,
  )

  ctx.restore()
}
      }

      animationId = requestAnimationFrame(detectFace)
      animationFrameRef.current = animationId
    }

    animationId = requestAnimationFrame(detectFace)
    animationFrameRef.current = animationId

    return () => {
      cancelAnimationFrame(animationId)
      animationFrameRef.current = null
      ctx.clearRect(0, 0, canvas.width, canvas.height)
    }
  }, [isFaceLandmarkerReady, cameraStatus])

  useEffect(() => {
    if (!isRecording) {
      return undefined
    }

    const timer = window.setInterval(() => {
      setElapsedSeconds((current) => {
        if (current + 1 >= targetSeconds) {
          const recorder = recorderRef.current
          if (recorder?.state === 'recording') {
            recorder.stop()
          } else {
            setIsRecording(false)
          }
          return targetSeconds
        }
        return current + 1
      })
    }, 1000)

    return () => window.clearInterval(timer)
  }, [isRecording, targetSeconds])

    // 録画停止処理
    function stopRecording() {
      // 音声録画を停止
      const audioRecorder = recorderRef.current
      if (audioRecorder?.state === 'recording') {
        audioRecorder.stop()
      }

      // 動画録画を停止
      const videoRecorder = videoRecorderRef.current
      if (videoRecorder?.state === 'recording') {
        videoRecorder.stop()
      }

      // 録画状態を終了に変更
      setIsRecording(false)
    }

//録画ができているか確認のためのダウンロード処理
function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')

  link.href = url
  link.download = filename
  link.click()

  URL.revokeObjectURL(url)
}

//録画ができているか確認のためのダウンロード処理
function downloadRecordings() {
  const audioBlob = audioBlobRef.current
  const videoBlob = videoBlobRef.current

  if (audioBlob) {
    downloadBlob(audioBlob, 'precoach-audio.webm')
  }

  if (videoBlob) {
    downloadBlob(videoBlob, 'precoach-video.webm')
  }
}

    // 音声・動画の保存完了を確認
function checkRecordingComplete() {
  const audioBlob = audioBlobRef.current
  const videoBlob = videoBlobRef.current

  // 両方の保存が完了するまで待機
  if (!audioBlob || !videoBlob) {
    return
  }

  // 解析の二重実行を防止
  if (analysisStartedRef.current) {
    return
  }

  analysisStartedRef.current = true

  void processRecording(audioBlob, videoBlob)
}

  async function processRecording(audio: Blob, video: Blob) {
    setIsVideoAnalyzing(true)
    setVideoAnalysisError('')
    try {
      const result = await uploadVideo(video)
      setVideoMetrics(result.video_metrics)
      await processAudioAndAnalyze(audio, result.video_metrics)
    } catch (error) {
      setVideoAnalysisError(
        error instanceof Error ? error.message : '動画の分析に失敗しました。',
      )
    } finally {
      setIsVideoAnalyzing(false)
    }
  }

  async function processAudioAndAnalyze(blob: Blob, metrics: VideoMetrics) {
    let phase: 'transcription' | 'analysis' = 'transcription'
    setIsTranscribing(true)
    setTranscriptionError('')
    setAnalysisError('')
    try {
      const result = await transcribeAudio(blob)
      if (!result.transcript) {
        setTranscriptionError('音声から発話を認識できませんでした。録音を確認して再度お試しください。')
        return
      }
      phase = 'analysis'
      setIsAnalyzing(true)
      const analysis = await analyzeContent({
        transcript: result.transcript,
        title: presentationTitle,
        duration_seconds: Math.round(result.duration_seconds),
        voice_metrics: result.voice_metrics,
        video_metrics: metrics,
      })
      window.sessionStorage.setItem(
        'precoach-analysis-result',
        JSON.stringify({
          transcript: result.transcript,
          voiceMetrics: result.voice_metrics,
          videoMetrics: analysis.video_metrics,
          score: analysis.score,
          feedback: analysis.feedback,
          model: analysis.model,
          practiceId: analysis.id,
        }),
      )
      window.location.replace('/analysis-result')
    } catch (error) {
      if (phase === 'transcription') {
        setTranscriptionError(error instanceof Error ? error.message : '音声認識に失敗しました。')
      } else {
        setAnalysisError(error instanceof Error ? error.message : 'LLM評価に失敗しました。')
      }
    } finally {
      setIsTranscribing(false)
      setIsAnalyzing(false)
    }
  }

  async function handleTranscribe() {
    if (audioBlob && videoMetrics) {
      await processAudioAndAnalyze(audioBlob, videoMetrics)
    } else if (audioBlob && videoBlobRef.current) {
      await processRecording(audioBlob, videoBlobRef.current)
    }
  }

  if (isVideoAnalyzing || isTranscribing || isAnalyzing) {
    const isTranscribingNow = isTranscribing
    const isVideoAnalyzingNow = isVideoAnalyzing
    return (
      <main className="analysis-loading-shell">
        <section className="analysis-loading-card" aria-labelledby="loading-title">
          <div className="analysis-loading-spinner" aria-hidden="true" />
          <h1 id="loading-title">
            {isVideoAnalyzingNow
              ? '録画動画を分析しています'
              : isTranscribingNow
                ? '音声を文字起こししています'
                : 'LLMが評価を生成しています'}
          </h1>
          <p className="analysis-loading-description">
            {isVideoAnalyzingNow
              ? '顔の向きと姿勢ランドマークを確認しています。動画は分析後に削除されます。'
              : isTranscribingNow
                ? '録音した音声を解析しています。'
                : '文字起こしと音声・動画の指標を使ってAIが評価しています。'}
          </p>
          <div
            className="analysis-loading-progress"
            role="progressbar"
            aria-label={
              isVideoAnalyzingNow
                ? '動画分析中'
                : isTranscribingNow
                  ? '文字起こし中'
                  : 'LLM評価生成中'
            }
          >
            <span />
          </div>
          <p className="analysis-loading-note" role="status" aria-live="polite">
            完了すると分析結果画面に移動します…
          </p>
        </section>
      </main>
    )
  }

  return (
    <main className="practice-shell">
      <p className="practice-breadcrumb">PreCoach / 04 発表・録画</p>

      <div className="practice-page">
        <header className="practice-header">
          <a className="practice-brand" href="/dashboard">
            PreCoach
          </a>
          <nav className="practice-nav" aria-label="ページ">
            <a href="/dashboard">ホーム</a>
            <span aria-hidden="true">/</span>
            <a href="/practice-settings">練習設定</a>
            <span aria-hidden="true">/</span>
            <a href="/practice-settings">設定</a>
          </nav>
        </header>

        <section className="practice-content" aria-labelledby="practice-title">
          <h1 id="practice-title">発表・録画</h1>
          <p>{presentationTitle}</p>

          <div className="recording-status">
            <div className="recording-status-main">
              <span className={`recording-dot${isRecording ? '' : ' is-stopped'}`} aria-hidden="true" />
              <strong>{isRecording ? '録画中' : '録画停止'}</strong>
              <strong>{formatTime(elapsedSeconds)} / {formatTime(targetSeconds)}</strong>
            </div>
            <div className="recording-status-actions">
              <span>目標 {formatTime(targetSeconds)}</span>
              <a href="/practice-settings">設定を確認する</a>
            </div>
          </div>

          <section className="camera-card" aria-labelledby="camera-title">
            <h2 id="camera-title">カメラ映像エリア</h2>
            <div className="practice-camera-container">
            <video
              ref={videoRef}
              className="practice-camera-preview"
              autoPlay
              muted
              playsInline
              aria-label="発表者のカメラ映像"
            />
            <canvas
              ref={canvasRef}
              className="practice-face-canvas"
            />
          </div>
            <p>
              {cameraStatus === 'connected'
                ? 'カメラ映像を表示中です。'
                : cameraStatus === 'checking'
                  ? 'カメラを確認しています。'
                  : 'カメラを使用できません。ブラウザの権限を確認してください。'}
            </p>
          </section>

          <p className="practice-note">
            {isRecording
              ? '録画終了後、動画と音声を分析してAI評価に反映します。'
              : '録画した動画・音声を分析しています。'}
          </p>
          {recordingError && (
            <p className="practice-error" role="alert">
              {recordingError}
            </p>
          )}
          {videoAnalysisError && (
            <p className="practice-error" role="alert">
              {videoAnalysisError}
            </p>
          )}

          <button
            className="stop-recording-button"
            type="button"
            onClick={stopRecording}
            disabled={!isRecording}
          >
            {isRecording ? '録画を終了' : '録画終了済み'}
          </button>
          
          {/* 録画ができているか確認のための動画ダウンロードボタン */}
          <button
          onClick={downloadRecordings}
          disabled={!audioBlobRef.current || !videoBlobRef.current}
        >
          録音・録画ファイルをダウンロード
        </button>
          {audioBlob && (
            <button
              className="transcribe-recording-button"
              type="button"
              onClick={() => void handleTranscribe()}
              disabled={isVideoAnalyzing || isTranscribing || isAnalyzing}
            >
              {videoAnalysisError
                ? '動画分析を再試行'
                : isVideoAnalyzing
                  ? '動画分析中…'
                  : isTranscribing
                    ? '文字起こし中…'
                    : isAnalyzing
                      ? 'LLMで評価中…'
                      : '再度LLM評価'}
            </button>
          )}
          {transcriptionError && (
            <p className="practice-error" role="alert">
              {transcriptionError}
            </p>
          )}
          {analysisError && (
            <p className="practice-error" role="alert">
              {analysisError}
            </p>
          )}
          {isTranscribing && <p className="practice-note" role="status">音声を解析しています…</p>}
          {isAnalyzing && <p className="practice-note" role="status">AIが評価しています…</p>}
        </section>

        <footer className="practice-footer">
          <span>WIREFRAME v0.1</span>
          <span aria-hidden="true">|</span>
          <span>表示データはサンプル</span>
          <span aria-hidden="true">|</span>
          <span>PC 1200px</span>
        </footer>
      </div>
    </main>
  )
}

export default PracticePage