'use client'

/** The app's layout and the chat's size on screen (lib/app-layout.ts), read off <html>, where both live. */
import { useSyncExternalStore } from 'react'
import { APP_LAYOUT_ATTR, CHAT_SIZE_ATTR, DEFAULT_APP_LAYOUT, getAppLayout, getChatSize, type AppLayout, type ChatSize } from '@/lib/app-layout'

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: [APP_LAYOUT_ATTR, CHAT_SIZE_ATTR] })
  return () => observer.disconnect()
}

/** On the server, and while the page hydrates, the default. */
export function useAppLayout(): AppLayout {
  return useSyncExternalStore<AppLayout>(subscribe, getAppLayout, () => DEFAULT_APP_LAYOUT)
}

export function useChatSize(): ChatSize {
  return useSyncExternalStore<ChatSize>(subscribe, getChatSize, () => 'side')
}
