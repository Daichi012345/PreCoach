import { useState } from 'react'
import type { VideoMetrics, VoiceMetrics } from './api'
import './AnalysisResultPage.css'

type AnalysisResult = {
  transcript: string
  voiceMetrics: VoiceMetrics
  videoMetrics?: VideoMetrics | null
  score?: number
  feedback: string
  model: string
  practiceId: number
}

type FeedbackSection = {
  title: string
  content: string
  isNextPracticeAdvice: boolean
}

function getFeedbackSections(feedback: string): FeedbackSection[] {
  const sections = feedback
    .split(/(?=【(?:良かった点|改善点|次回のアドバイス)】)/)
    .map((part) => {
      const match = part.match(/^【(良かった点|改善点|次回のアドバイス)】\s*([\s\S]*)$/)
      if (!match || !match[2].trim()) {
        return null
      }

      const isNextPracticeAdvice = match[1] === '次回のアドバイス'
      return {
        title: isNextPracticeAdvice ? '次の練習で意識すること' : match[1],
        content: match[2].trim(),
        isNextPracticeAdvice,
      }
    })
    .filter((section): section is FeedbackSection => section !== null)

  return sections.length > 0
    ? sections
    : [{ title: 'AIからのフィードバック', content: feedback, isNextPracticeAdvice: true }]
}

function AnalysisResultPage() {
  const [result] = useState<AnalysisResult | null>(() => {
    const stored = window.sessionStorage.getItem('precoach-analysis-result')
    if (!stored) {
      return null
    }
    try {
      return JSON.parse(stored) as AnalysisResult
    } catch {
      return null
    }
  })
  const videoMetrics = result?.videoMetrics
  const feedbackSections = result?.feedback ? getFeedbackSections(result.feedback) : []

  return (
    <main className="analysis-shell">
      <p className="analysis-breadcrumb">PreCoach / 06 分析結果</p>
      <div className="analysis-page">
        <header className="analysis-header">
          <a className="analysis-brand" href="/dashboard">
            PreCoach
          </a>
          <nav className="analysis-nav" aria-label="メインメニュー">
            <a href="/dashboard">ホーム</a>
            <span aria-hidden="true">/</span>
            <a href="/practice-settings">練習を始める</a>
            <span aria-hidden="true">/</span>
            <a href="/practice-settings">設定</a>
          </nav>
        </header>

        <section className="analysis-content" aria-labelledby="analysis-title">
          <h1 id="analysis-title">分析結果</h1>
          {typeof result?.score === 'number' && (
            <section className="analysis-card" aria-label="総合スコア">
              <h2>総合スコア</h2>
              <p>{result.score}点 / 100点</p>
            </section>
          )}

          {videoMetrics && (
            <section className="analysis-card analysis-voice-metrics" aria-labelledby="video-metrics-title">
              <h2 id="video-metrics-title">動画からの指標</h2>
              <dl className="voice-metrics-grid">
                <div>
                  <dt>顔検出率</dt>
                  <dd>{videoMetrics.face_detection_rate_percent}%</dd>
                </div>
                <div>
                  <dt>姿勢ランドマーク検出率</dt>
                  <dd>{videoMetrics.pose_detection_rate_percent}%</dd>
                </div>
                <div>
                  <dt>顔の向き（検出フレーム内）</dt>
                  <dd>
                    {['正面', '左', '右', '判定不能']
                      .filter((direction) => direction in videoMetrics.direction_percentages)
                      .map(
                        (direction) =>
                          `${direction} ${videoMetrics.direction_percentages[direction]}%`,
                      )
                      .join(' ・ ')}
                  </dd>
                </div>
                <div>
                  <dt>分析対象フレーム</dt>
                  <dd>{videoMetrics.frame_count}枚</dd>
                </div>
              </dl>
              <p className="voice-metrics-note">
                動画からの自動推定値です。顔や姿勢の検出率は、姿勢の良し悪しを直接示すものではありません。
                動画ファイル自体は保存せず、集計値のみを記録しています。
              </p>
            </section>
          )}

          {result?.voiceMetrics && (
            <section className="analysis-card analysis-voice-metrics" aria-labelledby="voice-metrics-title">
              <h2 id="voice-metrics-title">話し方の指標</h2>
              <dl className="voice-metrics-grid">
                <div>
                  <dt>発話中の話速</dt>
                  <dd>{result.voiceMetrics.speaking_rate_characters_per_minute} 文字/分</dd>
                </div>
                <div>
                  <dt>推定沈黙時間 / 割合</dt>
                  <dd>
                    {result.voiceMetrics.estimated_silence_seconds} 秒 /{' '}
                    {result.voiceMetrics.estimated_silence_ratio_percent}%
                  </dd>
                </div>
                <div>
                  <dt>1秒以上の間</dt>
                  <dd>{result.voiceMetrics.long_pause_count} 回</dd>
                </div>
                <div>
                  <dt>フィラー候補</dt>
                  <dd>
                    {result.voiceMetrics.filler_count} 回（{result.voiceMetrics.filler_per_minute} 回/分）
                  </dd>
                </div>
                <div>
                  <dt>繰り返し表現候補</dt>
                  <dd>{result.voiceMetrics.repeated_phrase_count} 箇所</dd>
                </div>
                <div>
                  <dt>発話文字数 / 発話時間</dt>
                  <dd>
                    {result.voiceMetrics.spoken_character_count} 文字 /{' '}
                    {result.voiceMetrics.speech_duration_seconds} 秒
                  </dd>
                </div>
              </dl>
              <p className="voice-metrics-note">
                文字起こしと発話区間からの自動推定です。沈黙・フィラー・繰り返しの判定には誤差があります。
              </p>
            </section>
          )}

          <section className="analysis-card analysis-advice" aria-labelledby="advice-title">
            <h2 id="advice-title">AIからのフィードバック</h2>
            {feedbackSections.length > 0 ? (
              <div className="analysis-feedback-grid">
                {feedbackSections.map((section) => (
                  <article
                    className={`analysis-feedback-item${section.isNextPracticeAdvice ? ' analysis-feedback-item--next' : ''}`}
                    key={section.title}
                  >
                    <h3>{section.title}</h3>
                    <p>{section.content}</p>
                  </article>
                ))}
              </div>
            ) : (
              <p className="analysis-feedback-error">
                評価結果を取得できませんでした。練習履歴を確認してください。
              </p>
            )}
            {result?.model && <small className="analysis-feedback-model">使用モデル: {result.model}</small>}
          </section>

          <section className="analysis-card analysis-transcript" aria-labelledby="transcript-title">
            <h2 id="transcript-title">音声の文字起こし結果</h2>
            <p>{result?.transcript || '文字起こし結果を取得できませんでした。'}</p>
          </section>

          <a
            className="analysis-repeat-button"
            href="/practice-settings"
          >
            もう一度練習する
          </a>
        </section>

        <footer className="analysis-footer">
          <span>WIREFRAME v0.1</span>
          <span aria-hidden="true">|</span>
          <span>音声指標は自動推定値</span>
          <span aria-hidden="true">|</span>
          <span>PC 1200px</span>
        </footer>
      </div>
    </main>
  )
}

export default AnalysisResultPage
