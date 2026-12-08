import { useEffect, useState } from 'react'
import './DashboardPage.css'
import { clearToken, getCurrentUser, getPractices, type Practice, type User } from './api'
import ScoreTrend from './ScoreTrend'

function DashboardPage() {
  const [user, setUser] = useState<User | null>(null)
  const [practices, setPractices] = useState<Practice[]>([])
  const [dateRange, setDateRange] = useState<{ monthStart: number; thirtyDaysAgo: number } | null>(null)

  useEffect(() => {
    Promise.all([getCurrentUser(), getPractices()])
      .then(([currentUser, userPractices]) => {
        setUser(currentUser)
        setPractices(userPractices)
        const now = new Date()
        const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
        const thirtyDaysAgo = new Date(now)
        thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30)
        setDateRange({
          monthStart: monthStart.getTime(),
          thirtyDaysAgo: thirtyDaysAgo.getTime(),
        })
      })
      .catch(() => {
        clearToken()
        window.location.assign('/login')
      })
  }, [])

  const latestPractices = practices.slice(0, 3)
  const thisMonthPractices = practices.filter(
    (practice) => dateRange !== null && Date.parse(practice.date) >= dateRange.monthStart,
  )
  const scoredPractices = practices.filter(
    (practice): practice is Practice & { score: number } => practice.score !== null,
  )
  const thisMonthScoredPractices = scoredPractices.filter(
    (practice) => dateRange !== null && Date.parse(practice.date) >= dateRange.monthStart,
  )
  const latestScoredPractice = scoredPractices[0]
  const averageScore =
    thisMonthScoredPractices.length === 0
      ? null
      : Math.round(
          thisMonthScoredPractices.reduce((total, practice) => total + practice.score, 0) /
            thisMonthScoredPractices.length,
        )
  const scoreChange =
    scoredPractices.length < 2
      ? null
      : scoredPractices[0].score - scoredPractices[scoredPractices.length - 1].score
  const trendPractices = scoredPractices
    .filter(
      (practice) =>
        dateRange !== null && Date.parse(practice.date) >= dateRange.thirtyDaysAgo,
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

  function handleLogout() {
    clearToken()
    window.location.assign('/login')
  }

  return (
    <main className="dashboard-shell">
      <div className="dashboard-page">
        <aside className="dashboard-sidebar">
          <a className="dashboard-sidebar-brand" href="/dashboard">
            PreCoach
          </a>
          <nav className="dashboard-sidebar-nav" aria-label="メインメニュー">
            <a className="is-active" href="/dashboard">
              <span aria-hidden="true">⌂</span> ホーム
            </a>
            <a href="/practice-settings">
              <span aria-hidden="true">＋</span> 練習を始める
            </a>
            <a href="/analysis-result">
              <span aria-hidden="true">⌁</span> 分析結果
            </a>
            <a href="/growth-record">
              <span aria-hidden="true">✦</span> 成長記録
            </a>
            <a href="/upgrade">
              <span aria-hidden="true">↑</span> アップグレード
            </a>
            <a href="/mypage">
              <span aria-hidden="true">●</span> マイページ
            </a>
          </nav>
          <button className="dashboard-sidebar-login" type="button" onClick={handleLogout}>
            ログアウト
          </button>
        </aside>

        <section className="dashboard-main" id="home" aria-labelledby="dashboard-title">
          <header className="dashboard-header">
            <div>
              <p className="dashboard-eyebrow">PreCoach / 02 ホーム</p>
              <h1 id="dashboard-title">{user ? `${user.name}さん、おかえりなさい！` : 'おかえりなさい！'}</h1>
            </div>
            <a className="dashboard-new-button" href="/practice-settings">
              新しい練習
            </a>
          </header>

          <section className="dashboard-stats" aria-label="練習サマリー">
            <article className="dashboard-stat-card">
              <span>練習回数</span>
              <strong>{thisMonthPractices.length}回</strong>
              <small>今月の合計</small>
            </article>
            <article className="dashboard-stat-card">
              <span>最新スコア</span>
              <strong>{latestScoredPractice ? `${latestScoredPractice.score}点` : '-'}</strong>
              <small>最新の採点済み練習</small>
            </article>
            <article className="dashboard-stat-card">
              <span>平均スコア</span>
              <strong>{averageScore === null ? '-' : `${averageScore}点`}</strong>
              <small>今月の採点平均</small>
            </article>
            <article className="dashboard-stat-card">
              <span>初回からの変化</span>
              <strong>
                {scoreChange === null ? '-' : `${scoreChange > 0 ? '+' : ''}${scoreChange}点`}
              </strong>
              <small>採点済み練習が2回以上で表示</small>
            </article>
          </section>

          <div className="dashboard-panels">
            <section className="dashboard-panel overview-panel" aria-labelledby="overview-title">
              <div className="dashboard-panel-heading">
                <h2 id="overview-title">総合スコアの推移</h2>
                <span>直近30日</span>
              </div>
              <div className="dashboard-chart" aria-label="総合スコアの推移グラフ">
                <div className="dashboard-gridline gridline-one" />
                <div className="dashboard-gridline gridline-two" />
                <div className="dashboard-gridline gridline-three" />
                <div className="dashboard-gridline gridline-four" />
                <ScoreTrend practices={trendPractices} />
                {trendPractices.length === 0 && (
                  <p className="dashboard-chart-empty">採点済みの練習はまだありません。</p>
                )}
              </div>
              <div className="dashboard-chart-labels">
                {trendLabelIndexes.map((index) => (
                  <span key={trendPractices[index].id}>
                    {new Date(trendPractices[index].date).toLocaleDateString('ja-JP', {
                      month: 'numeric',
                      day: 'numeric',
                    })}
                  </span>
                ))}
                {latestScoredPractice && <strong>最新 {latestScoredPractice.score}点</strong>}
              </div>
            </section>

            <section className="dashboard-panel activity-panel" aria-labelledby="activity-title">
              <div className="dashboard-panel-heading">
                <h2 id="activity-title">最近の練習履歴</h2>
              </div>
              <div className="dashboard-activity-list">
                {latestPractices.length === 0 ? (
                  <p>まだ練習履歴がありません。</p>
                ) : (
                  latestPractices.map((practice) => (
                    <a href="/analysis-result" key={practice.id}>
                      <span className="activity-icon">{practice.score ?? '-'}</span>
                      <span>
                        <strong>{practice.title}</strong>
                        <small>
                          {new Date(practice.date).toLocaleDateString('ja-JP')} ・{' '}
                          {Math.floor(practice.duration / 60)}分
                        </small>
                      </span>
                      <b>{practice.score === null ? '-' : `${practice.score}点`}</b>
                    </a>
                  ))
                )}
              </div>
            </section>
          </div>
        </section>
      </div>
    </main>
  )
}

export default DashboardPage
