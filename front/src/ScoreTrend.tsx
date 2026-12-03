import type { Practice } from './api'

function ScoreTrend({ practices }: { practices: Practice[] }) {
  const scoredPractices = practices.filter(
    (practice): practice is Practice & { score: number } => practice.score !== null,
  )

  if (scoredPractices.length === 0) {
    return null
  }

  const points = scoredPractices.map((practice, index) => {
    const x = scoredPractices.length === 1
      ? 50
      : (index / (scoredPractices.length - 1)) * 100
    const y = 90 - (practice.score / 100) * 80
    return { x, y, practice }
  })

  return (
    <svg
      className="score-trend-chart"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      role="img"
      aria-label="採点済み練習のスコア推移"
    >
      <polyline
        points={points.map(({ x, y }) => `${x},${y}`).join(' ')}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
      />
      {points.map(({ x, y, practice }) => (
        <circle
          key={practice.id}
          cx={x}
          cy={y}
          r="2"
          fill="currentColor"
          vectorEffect="non-scaling-stroke"
        >
          <title>{`${practice.title}: ${practice.score}点`}</title>
        </circle>
      ))}
    </svg>
  )
}

export default ScoreTrend
