/**
 * The editor's to-do lists (`- [ ] `, the / menu), drawn with the app's one
 * checkbox (styles/todo-checkbox.css). TipTap already draws the markup it needs
 * (label, input, an empty span, the words), so its node view stays and this
 * adds what it leaves out:
 *
 *  - in a read-only editor the box is disabled, so it takes no press, no focus
 *    and shows no hand (TipTap lets it be pressed and puts it back);
 *  - its spoken name is the line's words, kept up to date as they change
 *    (TipTap names it once, nested items included);
 *  - checked with the keyboard, it keeps the focus (TipTap moves it into the
 *    text, so the next Space would type), and its keys are its own: Tab or
 *    Backspace there never edits the text, while undo and redo still work.
 */
import type { NodeViewRenderer } from '@tiptap/core'
import type { Node as PMNode } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { TaskItem, TaskList } from 'novel'

const BOX = 'li.ni-todo > label > input'

/** The words of the line itself, without the items inside it. */
export const todoLabel = (node: PMNode): string => node.firstChild?.textContent.trim() || 'To-do'

const isUndoOrRedo = (event: KeyboardEvent) =>
  (event.metaKey || event.ctrlKey) && ['z', 'y'].includes(event.key.toLowerCase())

export const TodoList = TaskList.configure({
  HTMLAttributes: { class: 'not-prose ni-todos' },
})

export const TodoItem = TaskItem.extend({
  addNodeView() {
    const parent = this.parent?.() as NodeViewRenderer | null | undefined
    if (!parent) return null as unknown as NodeViewRenderer
    return (props) => {
      const { editor } = props
      const view = parent(props)
      const label = (view.dom as HTMLElement).querySelector('label')
      const box = label?.querySelector('input')
      if (!label || !box) return view

      box.disabled = editor.options.editable === false
      box.setAttribute('aria-label', todoLabel(props.node as PMNode))
      box.addEventListener('change', () => {
        // Pressed with the mouse, the box never has the focus (its mousedown is taken).
        if (document.activeElement !== box) return
        // TipTap's focus() runs in the next frame; this one is asked for after it.
        requestAnimationFrame(() => requestAnimationFrame(() => box.isConnected && box.focus()))
      })

      return {
        ...view,
        update: (node, ...rest) => {
          const kept = view.update?.(node, ...rest) ?? false
          if (kept) box.setAttribute('aria-label', todoLabel(node))
          return kept
        },
        stopEvent: (event) =>
          event.type.startsWith('key') && label.contains(event.target as Node) && !isUndoOrRedo(event as KeyboardEvent),
        // The box is this view's own: a change to it is never an edit of the text.
        ignoreMutation: (mutation) => mutation.type !== 'selection' && label.contains(mutation.target),
      }
    }
  },

  // An editor can be locked and unlocked while it is open; its nodes aren't redrawn then.
  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: new PluginKey('todoReadOnly'),
        view: (view) => {
          let editable: boolean | null = null
          const sync = () => {
            if (view.editable === editable) return
            editable = view.editable
            for (const box of view.dom.querySelectorAll<HTMLInputElement>(BOX)) box.disabled = !editable
          }
          sync()
          return { update: sync }
        },
      }),
    ]
  },
}).configure({
  HTMLAttributes: { class: 'ni-todo' },
  nested: true,
})
