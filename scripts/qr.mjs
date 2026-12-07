import QRCode from 'qrcode'
import { mkdirSync, writeFileSync } from 'node:fs'

const url = process.argv[2] ?? 'https://lotr.triiq.xyz'
mkdirSync('print', { recursive: true })
const options = { errorCorrectionLevel: 'M', margin: 2, color: { dark: '#23201b', light: '#ffffff' } }
writeFileSync('print/qr.svg', await QRCode.toString(url, { ...options, type: 'svg' }))
await QRCode.toFile('print/qr.png', url, { ...options, width: 1200 })
console.log(`print/qr.svg and print/qr.png -> ${url}`)
