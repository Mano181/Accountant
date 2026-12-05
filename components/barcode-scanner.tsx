'use client'

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'

interface BarcodeScannerProps {
  onScan: (barcode: string) => void
  onClose: () => void
}

export function BarcodeScanner({ onScan, onClose }: BarcodeScannerProps) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    type DetectorInstance = { detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]> }
    let detector: DetectorInstance | null = null
    let zxingStop: (() => void) | null = null

    async function startCamera() {
      return navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } },
      })
    }

    function scanFrame() {
      if (!videoRef.current || !detector) return
      detector.detect(videoRef.current).then((barcodes) => {
        if (barcodes.length > 0) {
          stop()
          onScan(barcodes[0].rawValue)
        } else {
          rafRef.current = requestAnimationFrame(scanFrame)
        }
      }).catch(() => {
        rafRef.current = requestAnimationFrame(scanFrame)
      })
    }

    function stop() {
      if (rafRef.current) cancelAnimationFrame(rafRef.current)
      zxingStop?.()
      streamRef.current?.getTracks().forEach((t) => t.stop())
    }

    async function start() {
      try {
        const stream = await startCamera()
        streamRef.current = stream

        if (!videoRef.current) return
        videoRef.current.srcObject = stream
        await videoRef.current.play()

        const BD = (window as unknown as { BarcodeDetector?: new (opts: object) => DetectorInstance }).BarcodeDetector

        if (BD) {
          // Native BarcodeDetector (Chrome 83+, Android Chrome)
          detector = new BD({
            formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a', 'upc_e', 'qr_code'],
          })
          scanFrame()
        } else {
          // ZXing fallback for Firefox / older browsers
          const { BrowserMultiFormatReader } = await import('@zxing/browser')
          const reader = new BrowserMultiFormatReader()
          const controls = await reader.decodeFromStream(stream, videoRef.current, (result) => {
            if (result) {
              stop()
              onScan(result.getText())
            }
          })
          zxingStop = () => controls.stop()
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        if (msg.includes('Permission') || msg.includes('NotAllowed')) {
          setError('Camera permission denied. Allow camera access and try again.')
        } else {
          setError('Could not start camera. ' + msg)
        }
      }
    }

    start()
    return () => { stop() }
  }, [onScan])

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black">
      <div className="flex items-center justify-between px-4 py-3">
        <span className="text-sm font-medium text-white">Scan barcode</span>
        <button onClick={onClose} aria-label="Close scanner" className="flex h-9 w-9 items-center justify-center rounded-full bg-white/20 text-white">
          <X className="h-5 w-5" />
        </button>
      </div>

      {error ? (
        <div className="flex flex-1 items-center justify-center p-6 text-center text-sm text-white/80">
          {error}
        </div>
      ) : (
        <div className="relative flex-1">
          <video ref={videoRef} className="h-full w-full object-cover" muted playsInline />
          {/* Scan guide */}
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="h-40 w-72 rounded-lg border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.5)]" />
          </div>
          <p className="absolute bottom-8 left-0 right-0 text-center text-xs text-white/70">
            Point camera at barcode
          </p>
        </div>
      )}
    </div>
  )
}
