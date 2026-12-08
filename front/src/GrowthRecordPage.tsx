import { useEffect, useState } from 'react'
import { clearToken, getPractices, type Practice } from './api'
import ScoreTrend from './ScoreTrend'
import './GrowthRecordPage.css'

function getScoreChangeLabel(change: number | null) {
  if (change === null) {
    return '2回以上の採点後に表示します'
  }
  return `初回から${change > 0 ? '+' : ''}${change}点`
}

function getNextAdvice(feedback: string | null) {
  if (!feedback) {
    return null
  }
  const marker = '【次回のアドバイス】'
  const markerIndex = feedback.lastIndexOf(marker)
  return markerIndex === -1
    ? feedback
    : feedback.slice(markerIndex + marker.length).trim()
}

function GrowthRecordPage() {
  const [practices, setPractices] = useState<Practice[]>([])
  const [thirtyDaysAgo, setThirtyDaysAgo] = useState<number | null>(null)

  useEffect(() => {
    getPractices()
      .then((userPractices) => {
        const cutoff = new Date()
        cutoff.setDate(cutoff.getDate() - 30)
        setThirtyDaysAgo(cutoff.getTime())
        setPractices(userPractices)
      })
      .catch(() => {
        clearToken()
        window.location.assign('/login')
      })
  }, [])

  const scoredPractices = practices.filter(
    (practice): practice is Practice & { score: number } => practice.score !== null,
  )
  const firstScoredPractice = scoredPractices[scoredPractices.length - 1]
  const latestScoredPractice = scoredPractices[0]
  const scoreChange =
    firstScoredPractice && latestScoredPractice && scoredPractices.length > 1
      ? latestScoredPractice.score - firstScoredPractice.score
      : null
  const trendPractices = scoredPractices
    .filter(
      (practice) =>
        thirtyDaysAgo !== null && Date.parse(practice.date) >= thirtyDaysAgo,
    )
    .slice(0, 8)
    .reverse()
  const trendLabelIndexes =
    trendPractices.length === 0
      ? []
      : [...new Set([
          0,
          Math.floor((trendPractices.length - 1) / 2),
          trendPractices.length - 1,
        ])]
  const latestAdvice = getNextAdvice(practices[0]?.feedback ?? null)

  return (
    <main className="growth-record-shell">
      <p className="growth-record-breadcrumb">PreCoach / 07 成長記録・改善点の履歴</p>

      <div className="growth-record-page">
        <header className="growth-record-header">
          <a className="growth-record-brand" href="/dashboard">
            PreCoach
          </a>
          <nav className="growth-record-nav" aria-label="ページ">
            <a href="/dashboard">ホーム</a>
            <span aria-hidden="true">/</span>
            <a href="/practice-settings">練習を始める</a>
            <span aria-hidden="true">/</span>
            <a href="/growth-record">成長記録</a>
            <span aria-hidden="true">/</span>
            <a href="/practice-settings">設定</a>
          </nav>
        </header>

        <section className="growth-record-content" aria-labelledby="growth-record-title">
          <h1 id="growth-record-title">成長記録</h1>

          <section className="growth-card comparison-card" aria-labelledby="comparison-title">
            <div className="growth-card-heading">
              <h2 id="comparison-title">採点済み練習の比較</h2>
              <strong>全{practices.length}回 / 採点済み{scoredPractices.length}回</strong>
            </div>
            <p>発表内容の構成・根拠・分かりやすさ・まとめを各25点で評価しています。</p>
          </section>

          <section className="growth-card summary-card" aria-label="成長サマリー">
            <div>
              <strong>
                初回スコア：
                {firstScoredPractice ? `${firstScoredPractice.score}点` : '未採点'}
              </strong>
              <span aria-hidden="true">｜</span>
              <strong>
                最新スコア：
                {latestScoredPractice ? `${latestScoredPractice.score}点` : '未採点'}
              </strong>
              <span aria-hidden="true">｜</span>
              <strong>{getScoreChangeLabel(scoreChange)}</strong>
            </div>
            {practices.length === 0 && <p>練習を完了すると、ここに記録が表示されます。</p>}
          </section>

          <section className="growth-card score-card" aria-labelledby="score-title">
            <h2 id="score-title">総合スコアの推移（直近30日）</h2>
            <div className="score-chart">
              <div className="chart-line chart-line-one" />
              <div className="chart-line chart-line-two" />
              <div className="chart-line chart-line-three" />
              <div className="chart-line chart-line-four" />
              <div className="chart-axis" />
              <ScoreTrend practices={trendPractices} />
              {trendPractices.length === 0 && (
                <p className="score-chart-empty">直近30日の採点済み練習はありません。</p>
              )}
            </div>
            <p className="chart-legend">0〜100点。採点済みの練習だけを表示しています。</p>
            <div className="score-dates">
              {trendLabelIndexes.map((index) => (
                <span key={trendPractices[index].id}>
                  {new Date(trendPractices[index].date).toLocaleDateString('ja-JP', {
                    month: 'numeric',
                    day: 'numeric',
                  })}
                  ：{trendPractices[index].score}点
                </span>
              ))}
            </div>
          </section>

          <section className="growth-card history-card" aria-labelledby="history-title">
            <h2 id="history-title">練習ごとの評価履歴</h2>
            {practices.length === 0 ? (
              <p>まだ練習履歴がありません。</p>
            ) : (
              <div className="practice-history-list">
                {practices.slice(0, 10).map((practice) => (
                  <article className="practice-history-entry" key={practice.id}>
                    <div className="practice-history-heading">
                      <div>
                        <h3>{practice.title}</h3>
                        <time dateTime={practice.date}>
                          {new Date(practice.date).toLocaleDateString('ja-JP')} ・{' '}
                          {Math.floor(practice.duration / 60)}分
                        </time>
                      </div>
                      <strong>{practice.score === null ? '未採点' : `${practice.score}点`}</strong>
                    </div>
                    <p>{practice.feedback || '評価コメントはありません。'}</p>
                    {practice.video_metrics && (
                      <p>
                        動画指標：顔検出率 {practice.video_metrics.face_detection_rate_percent}% ・
                        正面向き率 {practice.video_metrics.direction_percentages['正面'] ?? 0}% ・
                        姿勢ランドマーク検出率 {practice.video_metrics.pose_detection_rate_percent}%
                      </p>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="growth-card next-goal-card">
            <h2>次回に向けた直近のアドバイス</h2>
            <p>{latestAdvice || '練習後にAI評価が保存されると、ここに表示されます。'}</p>
          </section>
        </section>
      </div>
    </main>
  )
}

export default GrowthRecordPage
