'use client'
// The Record window's "Your script" step: the script to read while recording (typed, pasted, or copied from one
// of the workspace's scripts) and the points to make, one per item. Kept for the next take (usePrompterContent).
import { useState } from 'react'
import { cleanItemText, itemsFromText } from '@/lib/studio/prompter/checklist'
import { MAX_ITEM_CHARS, MAX_ITEMS, MAX_SCRIPT_CHARS, type PrompterContent } from '@/lib/studio/prompter/content'
import { StudioSelect } from '../ui/controls'
import { Icon } from '../ui/icons'
import { newItemId, type PrompterStore } from './usePrompterContent'

type ScriptSummary = { id: string; title: string; beats: { text: string; label?: string }[] }

type Props = {
  store: PrompterStore
  /** The workspace's scripts, to copy one in. */
  scripts: ScriptSummary[]
  /** The storyboard beats' own lines, when recording into beats (they are the script then). */
  beatLines?: { text: string }[] | null
  disabled?: boolean
}

export function PrompterSetup({ store, scripts, beatLines, disabled }: Props) {
  const { content, change } = store
  const [draft, setDraft] = useState('')
  const set = (patch: Partial<PrompterContent>) => change({ ...content, ...patch })
  const useScript = (id: string) => {
    const script = scripts.find((s) => s.id === id)
    if (script) set({ script: script.beats.map((b) => b.text).join('\n').slice(0, MAX_SCRIPT_CHARS) })
  }
  const add = (text: string) => {
    // A pasted list makes one item per line.
    const fresh = itemsFromText(text, newItemId).map((i) => ({ ...i, text: i.text.slice(0, MAX_ITEM_CHARS) }))
    if (!fresh.length) return
    set({ items: [...content.items, ...fresh].slice(0, MAX_ITEMS) })
    setDraft('')
  }
  const full = content.items.length >= MAX_ITEMS

  return <>
    {beatLines?.length
      ? <p className="xd-say">Your scenes’ own words are the script ({beatLines.length} {beatLines.length === 1 ? 'line' : 'lines'}).</p>
      : <div className="sx-lab">
        <label htmlFor="rd-prompter-script">What you’ll say</label>
        <textarea id="rd-prompter-script" className="sx-in" rows={6} maxLength={MAX_SCRIPT_CHARS} disabled={disabled} placeholder="Type or paste it, one line per thought"
          value={content.script} onChange={(e) => set({ script: e.target.value })} />
        <span className="sx-s">It scrolls as you speak. You don’t have to read it word for word.</span>
        {scripts.length ? <StudioSelect size="normal" aria-label="Use a script" value="" disabled={disabled} onChange={useScript}>
          <option value="">Use a script…</option>
          {scripts.map((s) => <option key={s.id} value={s.id}>{s.title}, {s.beats.length} lines</option>)}
        </StudioSelect> : null}
      </div>}
    <div className="sx-lab" role="group" aria-label="Things to mention">Things to mention
      {content.items.length ? <ol className="sx-card rd-list">
        {content.items.map((item, i) => <li key={item.id} className="sx-li">
          <input className="rd-item" aria-label={`Item ${i + 1}`} maxLength={MAX_ITEM_CHARS} disabled={disabled} value={item.text}
            onChange={(e) => set({ items: content.items.map((x) => (x.id === item.id ? { ...x, text: e.target.value } : x)) })}
            onBlur={(e) => { const text = cleanItemText(e.target.value); set({ items: text ? content.items.map((x) => (x.id === item.id ? { ...x, text } : x)) : content.items.filter((x) => x.id !== item.id) }) }} />
          <button type="button" className="sx-ib" disabled={disabled} title="Remove" aria-label={`Remove item ${i + 1}`} onClick={() => set({ items: content.items.filter((x) => x.id !== item.id) })}><Icon name="close" /></button>
        </li>)}
      </ol> : null}
      {!full ? <input className="sx-in" aria-label="Add an item" placeholder="Add one, then press Enter" disabled={disabled} value={draft} maxLength={MAX_ITEM_CHARS * MAX_ITEMS}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(draft) } }}
        onPaste={(e) => { const text = e.clipboardData.getData('text'); if (text.includes('\n')) { e.preventDefault(); add(text) } }} /> : <span className="sx-s">That’s the most it holds.</span>}
    </div>
    {store.error ? <p className="sx-s rd-warn" role="alert">{store.error}</p> : null}
  </>
}
