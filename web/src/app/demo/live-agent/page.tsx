import { HUD_CSS } from '@/app/hud/agent/hud-css'
import DemoLiveAgentScreen from './screen'

/**
 * The live agent's window on a made-up call (components/demo/demo-live-agent.tsx),
 * on a see-through page: what scripts/shoot-demo-screens.ts photographs, light
 * and dark, for the public pages' pictures of it.
 */
export const metadata = { title: 'Native Intelligence', robots: { index: false, follow: false } }

export default function DemoLiveAgentPage() {
  return (
    <>
      {/* No shadow of its own: the page that shows the picture casts one, and the picture's edge would cut it. */}
      <style>{`${HUD_CSS}.agent-hud, .agent-hud > :first-child { box-shadow: none !important; }`}</style>
      <DemoLiveAgentScreen />
    </>
  )
}
