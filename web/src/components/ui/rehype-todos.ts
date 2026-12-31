/**
 * rehypeTodos: a rehype (hast) plugin that gives a to-do in rendered markdown
 * (`- [ ]`, `- [x]`) the markup of the app's one checkbox
 * (styles/todo-checkbox.css), the same as the editor's:
 *
 *   <li class="ni-todo"><label><input disabled><span></span></label><div><p>Words</p> …</div></li>
 *
 * remark-gfm puts a bare checkbox in front of the words instead, inside their
 * <p> when the list is loose. It is always read-only here: rendered markdown
 * has nothing to save a check to.
 */

interface HastNode {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: HastNode[]
}

/** The words' element: a <p> of its own name, so it never becomes one of the
 *  read-aloud section anchors every other <p> can be (markdown-sections.tsx). */
export const TODO_WORDS_ELEMENT = 'todo-words'

/** What can follow an item's words in a tight list; everything before it is the words. */
const BLOCK_TAGS = new Set(['ul', 'ol', 'p', 'pre', 'blockquote', 'table', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'])

const isElement = (node: HastNode | undefined, tag?: string): node is HastNode =>
  node?.type === 'element' && (!tag || node.tagName === tag)

const isBlank = (node: HastNode) => node.type === 'text' && !node.value?.trim()

const hasClass = (node: HastNode, name: string) => {
  const classes = node.properties?.className
  return Array.isArray(classes) && classes.includes(name)
}

const textOf = (node: HastNode): string => node.value ?? (node.children ?? []).map(textOf).join('')

const element = (tagName: string, children: HastNode[], properties: Record<string, unknown> = {}): HastNode =>
  ({ type: 'element', tagName, properties, children })

function todoItem(item: HastNode): void {
  const children = [...(item.children ?? [])]
  while (children[0] && isBlank(children[0])) children.shift()

  // Loose: the first <p> holds the checkbox and the words. Tight: they stand in the item itself.
  let words: HastNode[]
  let rest: HastNode[]
  if (isElement(children[0], 'p')) {
    words = children[0].children ?? []
    rest = children.slice(1)
  } else {
    const end = children.findIndex((child) => isElement(child) && BLOCK_TAGS.has(child.tagName!))
    words = end < 0 ? children : children.slice(0, end)
    rest = end < 0 ? [] : children.slice(end)
  }

  const at = words.findIndex((child) => isElement(child, 'input'))
  if (at < 0) return
  const checked = Boolean(words[at].properties?.checked)
  words = words.filter((_, i) => i !== at)
  // The space remark-gfm leaves between the checkbox and the words.
  if (words[0]?.type === 'text') words[0] = { ...words[0], value: words[0].value?.trimStart() }

  item.properties = { ...item.properties, className: ['ni-todo'] }
  item.children = [
    element('label', [
      element('input', [], {
        type: 'checkbox',
        checked,
        disabled: true,
        ariaLabel: words.map(textOf).join('').trim() || 'To-do',
      }),
      element('span', []),
    ]),
    element('div', [element(TODO_WORDS_ELEMENT, words), ...rest]),
  ]
}

function transform(node: HastNode): void {
  for (const child of node.children ?? []) transform(child)
  if (!isElement(node)) return
  if (hasClass(node, 'contains-task-list')) node.properties = { ...node.properties, className: ['ni-todos'] }
  if (node.tagName === 'li' && hasClass(node, 'task-list-item')) todoItem(node)
}

/** The rehype plugin. */
export function rehypeTodos() {
  return (tree: HastNode): void => transform(tree)
}
