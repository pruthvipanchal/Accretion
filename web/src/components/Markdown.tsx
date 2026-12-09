// A tiny Markdown renderer for coach reviews. It builds React elements and
// never injects HTML, so model output cannot smuggle markup or scripts.
import type { ReactNode } from 'react'

function inline(text: string, key: string): ReactNode[] {
  const out: ReactNode[] = []
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`)/g
  let last = 0
  let m: RegExpExecArray | null
  let i = 0
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    const tok = m[0]
    const k = `${key}-${i++}`
    if (tok.startsWith('**')) out.push(<strong key={k}>{tok.slice(2, -2)}</strong>)
    else if (tok.startsWith('`')) out.push(<code key={k}>{tok.slice(1, -1)}</code>)
    else out.push(<em key={k}>{tok.slice(1, -1)}</em>)
    last = m.index + tok.length
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

export function Markdown({ source }: { source: string }) {
  const blocks: ReactNode[] = []
  const lines = source.replace(/\r/g, '').split('\n')
  let i = 0
  while (i < lines.length) {
    const line = lines[i].trim()
    if (!line) {
      i++
      continue
    }
    if (/^[-*•]\s+/.test(line)) {
      const items: ReactNode[] = []
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(<li key={i}>{inline(lines[i].trim().replace(/^[-*•]\s+/, ''), `u${i}`)}</li>)
        i++
      }
      blocks.push(<ul key={`ul${i}`}>{items}</ul>)
      continue
    }
    if (/^\d+[.)]\s+/.test(line)) {
      const items: ReactNode[] = []
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
        items.push(<li key={i}>{inline(lines[i].trim().replace(/^\d+[.)]\s+/, ''), `o${i}`)}</li>)
        i++
      }
      blocks.push(<ol key={`ol${i}`}>{items}</ol>)
      continue
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line)
    if (heading) {
      blocks.push(
        <p key={`h${i}`}>
          <strong>{heading[1]}</strong>
        </p>,
      )
      i++
      continue
    }
    const para: string[] = []
    while (i < lines.length && lines[i].trim() && !/^([-*•]|\d+[.)])\s+/.test(lines[i].trim())) {
      para.push(lines[i].trim())
      i++
    }
    blocks.push(<p key={`p${i}`}>{inline(para.join(' '), `p${i}`)}</p>)
  }
  return <>{blocks}</>
}
