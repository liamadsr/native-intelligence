'use client'

/** How the chat will look, in the website's own colors: always light, as it is for visitors. A picture, so nothing in it is pressed. */
import { ArrowUp, Image as Picture, X } from 'lucide-react'
import { inkOn, type Look } from '@/lib/site-chat/types'
import { cn } from '@/lib/utils'

export function LookPreview({ look, people, hours, phone }: { look: Look; people: boolean; hours: string; phone: boolean }) {
  const ink = inkOn(look.color)
  const pill = 'w-fit rounded-full border px-3.5 py-2 text-[12.5px] font-semibold leading-4'
  const field = 'mt-1 h-9 rounded-lg border border-[#cfd2cc]'
  return (
    <div role="img" aria-label={`The chat as visitors see it${phone ? ', on a phone' : ''}: ${look.name}. ${people ? 'A form to write to you.' : look.greeting}`} className={cn(phone && 'mx-auto w-[270px] rounded-[38px] border-[7px] border-[#1c1c1e] bg-white')}>
      <div aria-hidden className={cn('flex h-[560px] flex-col overflow-hidden bg-white text-[#1d2a22]', phone ? 'rounded-[31px] pt-5' : 'rounded-[22px] border border-black/10 shadow-[0_12px_32px_rgba(0,0,0,0.12)]')}>
        <div className="flex items-center gap-3 border-b border-[#e6e6e0] px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="truncate text-[13.5px] font-semibold leading-5">{look.name}</p>
            <p className="truncate text-[11px] leading-4 text-[#5c665f]">{people ? 'A person answers' : 'AI assistant. Ask for a person any time.'}</p>
          </div>
          <X className="size-4" />
        </div>
        {people ? (
          <div className="flex flex-1 flex-col gap-3 p-4 text-[12.5px]">
            <p className="leading-5">Write to us and a person will answer. We’re here {hours}.</p>
            {['Your name', 'Phone or email'].map((w) => (
              <div key={w} className="font-semibold">{w}<div className={field} /></div>
            ))}
            <div className="font-semibold">Your message<div className={cn(field, 'h-20')} /></div>
            <div className="rounded-full py-2.5 text-center font-semibold" style={{ background: look.color, color: ink }}>Send</div>
          </div>
        ) : (
          <>
            <div className="flex min-h-0 flex-1 flex-col justify-end gap-2.5 p-3.5">
              <p className="text-[10.5px] text-[#5c665f]">AI assistant</p>
              <p className="w-fit max-w-[85%] break-words rounded-2xl bg-[#f4f0e6] px-3 py-2 text-[12.5px] leading-[18px]">{look.greeting}</p>
              {[...look.suggestions, 'Talk to a person'].map((s) => (
                <span key={s} className={pill} style={{ borderColor: look.color, color: ink === '#ffffff' ? look.color : '#1d2a22' }}>{s}</span>
              ))}
            </div>
            <div className="px-3 pb-3">
              <div className="flex h-10 items-center gap-2 rounded-full border border-[#cfd2cc] pl-3 pr-1 text-[12.5px] text-[#5c665f]">
                <Picture className="size-4" />
                <span className="flex-1">Write a message</span>
                <span className="grid size-8 place-items-center rounded-full opacity-50" style={{ background: look.color, color: ink }}><ArrowUp className="size-4" /></span>
              </div>
              <p className="mt-2 text-center text-[10px] text-[#5c665f]">Your chat is saved so we can answer.{look.privacyUrl ? ' Privacy' : ''}</p>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
