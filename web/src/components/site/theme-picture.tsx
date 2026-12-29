/**
 * A picture of the app that follows the page's theme: `src` is the dark one
 * and `<name>-light.webp` beside it the light one. Both are in the markup and
 * one is shown (the theme is a class on the page, so no media query knows it);
 * the hidden one is lazy and drawn nowhere, so it is never fetched.
 */
import { cn } from '@/lib/utils'

export const lightPicture = (src: string) => src.replace(/\.webp$/, '-light.webp')

export function ThemePicture({ src, alt, width, height, className }: { src: string; alt: string; width: number; height: number; className?: string }) {
  const shared = { width, height, loading: 'lazy', decoding: 'async' } as const
  return (
    <>
      <img {...shared} alt={alt} src={src} className={cn('hidden h-auto w-full dark:block', className)} />
      <img {...shared} alt={alt} src={lightPicture(src)} className={cn('h-auto w-full dark:hidden', className)} />
    </>
  )
}
