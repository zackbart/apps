/// <reference types="vite/client" />

declare module 'virtual:reader-config' {
  const config: {
    hasBook: boolean
    title: string
    author: string
    hasCover: boolean
    fonts: { url: string; weight: number; style: 'normal' | 'italic' }[]
  }
  export default config
}
