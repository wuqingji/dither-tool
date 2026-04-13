import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import './App.css'

const FILE_HINT = '图片支持 jpg/png/webp，视频支持 mp4/mov/webm。视频建议不超过 5MB（仅提示，不限制）。'
const ACCEPT_TYPES = '.jpg,.jpeg,.png,.webp,.mp4,.mov,.webm'
const IMAGE_TYPES = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm']
const MAX_SIZE_OPTIONS = [
  { label: '不限制', value: '0' },
  { label: '480px', value: '480' },
  { label: '720px', value: '720' },
  { label: '1080px', value: '1080' },
]
const ALGO_OPTIONS = [
  { value: 'floyd', label: 'Floyd-Steinberg' },
  { value: 'bayer', label: 'Bayer 有序抖动' },
]
const STYLE_OPTIONS = [
  { value: 'dither', label: 'Dither' },
  { value: 'ascii', label: 'ASCII' },
]
const PALETTE_OPTIONS = [
  { value: 'gb4', label: 'Game Boy 4色' },
  { value: 'gray2', label: '双色调 2 色' },
  { value: 'gray8', label: '8 色调色板' },
]
const DEFAULT_CUSTOM_PALETTES = {
  gb4: ['#0f380f', '#306230', '#8bac0f', '#9bbc0f'],
  gray2: ['#000000', '#ffffff'],
  gray8: ['#000000', '#242424', '#484848', '#6d6d6d', '#919191', '#b6b6b6', '#dadada', '#ffffff'],
}
const VIDEO_FORMAT_OPTIONS = [
  { value: 'webm', label: 'WebM' },
  { value: 'mp4', label: 'MP4（依赖浏览器支持）' },
]

const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

function hexToRgb(hex) {
  const safeHex = hex.replace('#', '')
  const r = Number.parseInt(safeHex.slice(0, 2), 16)
  const g = Number.parseInt(safeHex.slice(2, 4), 16)
  const b = Number.parseInt(safeHex.slice(4, 6), 16)
  return [r, g, b]
}

function getPalette(type, customGbHex) {
  if (type === 'gb4' || type === 'gray2' || type === 'gray8') {
    return customGbHex.map(hexToRgb)
  }
  return DEFAULT_CUSTOM_PALETTES.gb4.map(hexToRgb)
}

const luma = (r, g, b) => (0.299 * r) + (0.587 * g) + (0.114 * b)

function applyAdjustments(imageData, brightness, contrast, highlights, shadows) {
  const { data } = imageData
  const brightnessOffset = (brightness / 100) * 255
  const contrastFactor = (259 * (contrast + 255)) / (255 * (259 - contrast))
  const highlightStrength = highlights / 100
  const shadowStrength = shadows / 100
  for (let i = 0; i < data.length; i += 4) {
    const baseR = contrastFactor * (data[i] - 128) + 128 + brightnessOffset
    const baseG = contrastFactor * (data[i + 1] - 128) + 128 + brightnessOffset
    const baseB = contrastFactor * (data[i + 2] - 128) + 128 + brightnessOffset

    const localLuma = clamp(luma(baseR, baseG, baseB), 0, 255) / 255
    const highlightMask = localLuma ** 1.25
    const shadowMask = (1 - localLuma) ** 1.25
    const toneOffset = (highlightStrength * highlightMask * 90) + (shadowStrength * shadowMask * 90)

    const adjustedR = baseR + toneOffset
    const adjustedG = baseG + toneOffset
    const adjustedB = baseB + toneOffset
    data[i] = clamp(adjustedR, 0, 255)
    data[i + 1] = clamp(adjustedG, 0, 255)
    data[i + 2] = clamp(adjustedB, 0, 255)
  }
  return imageData
}

function applyDynamicRangeAndGamma(imageData, blackPoint, whitePoint, gamma) {
  const { data } = imageData
  const black = clamp(blackPoint, 0, 254)
  const white = clamp(whitePoint, black + 1, 255)
  const range = white - black
  const gammaSafe = clamp(gamma, 0.2, 4)

  for (let i = 0; i < data.length; i += 4) {
    const normalize = (value) => {
      const normalized = clamp((value - black) / range, 0, 1)
      const gammaCorrected = normalized ** (1 / gammaSafe)
      return clamp(gammaCorrected * 255, 0, 255)
    }
    data[i] = normalize(data[i])
    data[i + 1] = normalize(data[i + 1])
    data[i + 2] = normalize(data[i + 2])
  }
  return imageData
}

function applyLocalContrastAndSharpness(imageData, localContrast, sharpness) {
  const { data, width, height } = imageData
  if (localContrast === 0 && sharpness === 0) return imageData

  const length = width * height
  const luminance = new Float32Array(length)
  const blurred = new Float32Array(length)

  for (let i = 0; i < length; i += 1) {
    const di = i * 4
    luminance[i] = luma(data[di], data[di + 1], data[di + 2])
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let sum = 0
      let count = 0
      for (let ny = y - 1; ny <= y + 1; ny += 1) {
        for (let nx = x - 1; nx <= x + 1; nx += 1) {
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue
          sum += luminance[ny * width + nx]
          count += 1
        }
      }
      blurred[y * width + x] = count > 0 ? sum / count : luminance[y * width + x]
    }
  }

  const localContrastFactor = (localContrast / 100) * 0.85
  const sharpnessFactor = (sharpness / 100) * 1.2
  for (let i = 0; i < length; i += 1) {
    const detail = luminance[i] - blurred[i]
    const offset = (detail * localContrastFactor) + (detail * sharpnessFactor)
    const di = i * 4
    data[di] = clamp(data[di] + offset, 0, 255)
    data[di + 1] = clamp(data[di + 1] + offset, 0, 255)
    data[di + 2] = clamp(data[di + 2] + offset, 0, 255)
  }
  return imageData
}

function applyPreprocessChain(
  imageData,
  brightness,
  contrast,
  highlights,
  shadows,
  blackPoint,
  whitePoint,
  gamma,
  localContrast,
  sharpness,
) {
  applyAdjustments(imageData, brightness, contrast, highlights, shadows)
  applyDynamicRangeAndGamma(imageData, blackPoint, whitePoint, gamma)
  applyLocalContrastAndSharpness(imageData, localContrast, sharpness)
}

function quantizeToLevel(value, levels) {
  if (levels <= 1) return 0
  const scaled = clamp(value / 255, 0, 1) * (levels - 1)
  return Math.round(scaled)
}

function paintWithLevels(imageData, levelMap, palette) {
  const { data } = imageData
  for (let i = 0; i < levelMap.length; i += 1) {
    const color = palette[levelMap[i]]
    const index = i * 4
    data[index] = color[0]
    data[index + 1] = color[1]
    data[index + 2] = color[2]
  }
  return imageData
}

function applyBayerDither(imageData, palette) {
  const { data, width, height } = imageData
  const matrix = [
    [0, 8, 2, 10],
    [12, 4, 14, 6],
    [3, 11, 1, 9],
    [15, 7, 13, 5],
  ]
  const strength = 28
  const levels = palette.length
  const levelMap = new Uint8Array(width * height)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4
      const threshold = ((matrix[y % 4][x % 4] / 15) - 0.5) * strength
      const intensity = clamp(luma(data[i], data[i + 1], data[i + 2]) + threshold, 0, 255)
      levelMap[y * width + x] = quantizeToLevel(intensity, levels)
    }
  }
  return paintWithLevels(imageData, levelMap, palette)
}

function applyFloydDither(imageData, palette) {
  const { data, width, height } = imageData
  const levels = palette.length
  const total = width * height
  const work = new Float32Array(total)
  const levelMap = new Uint8Array(total)
  for (let i = 0; i < total; i += 1) {
    const di = i * 4
    work[i] = luma(data[di], data[di + 1], data[di + 2])
  }

  const spread = (x, y, factor, error) => {
    if (x < 0 || x >= width || y < 0 || y >= height) return
    const index = y * width + x
    work[index] += error * factor
  }

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const pixelIndex = y * width + x
      const oldValue = clamp(work[pixelIndex], 0, 255)
      const level = quantizeToLevel(oldValue, levels)
      levelMap[pixelIndex] = level

      const quantizedValue = levels <= 1 ? 0 : (level / (levels - 1)) * 255
      const error = oldValue - quantizedValue
      work[pixelIndex] = quantizedValue

      spread(x + 1, y, 7 / 16, error)
      spread(x - 1, y + 1, 3 / 16, error)
      spread(x, y + 1, 5 / 16, error)
      spread(x + 1, y + 1, 1 / 16, error)
    }
  }
  return paintWithLevels(imageData, levelMap, palette)
}

function ditherImageData(
  imageData,
  algorithm,
  palette,
  brightness,
  contrast,
  highlights,
  shadows,
  blackPoint,
  whitePoint,
  gamma,
  localContrast,
  sharpness,
) {
  applyPreprocessChain(
    imageData,
    brightness,
    contrast,
    highlights,
    shadows,
    blackPoint,
    whitePoint,
    gamma,
    localContrast,
    sharpness,
  )
  if (algorithm === 'bayer') return applyBayerDither(imageData, palette)
  return applyFloydDither(imageData, palette)
}

function drawProcessedFrame(source, originalCanvas, outputCanvas, config) {
  const {
    maxSize,
    pixelSize,
    palette,
    algorithm,
    brightness,
    contrast,
    highlights,
    shadows,
    blackPoint,
    whitePoint,
    gamma,
    localContrast,
    sharpness,
    styleMode,
    asciiChars,
    asciiForeground,
    asciiBackground,
  } = config
  const sourceWidth = source.videoWidth ?? source.width
  const sourceHeight = source.videoHeight ?? source.height
  if (!sourceWidth || !sourceHeight) return

  const ratio = maxSize > 0 ? Math.min(1, maxSize / Math.max(sourceWidth, sourceHeight)) : 1
  const targetWidth = Math.max(1, Math.round(sourceWidth * ratio))
  const targetHeight = Math.max(1, Math.round(sourceHeight * ratio))
  const sampledWidth = Math.max(1, Math.floor(targetWidth / pixelSize))
  const sampledHeight = Math.max(1, Math.floor(targetHeight / pixelSize))

  const tempCanvas = document.createElement('canvas')
  tempCanvas.width = sampledWidth
  tempCanvas.height = sampledHeight
  const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true })
  if (!tempCtx) return
  tempCtx.imageSmoothingEnabled = false
  tempCtx.drawImage(source, 0, 0, sampledWidth, sampledHeight)
  const imageData = tempCtx.getImageData(0, 0, sampledWidth, sampledHeight)

  if (originalCanvas) {
    originalCanvas.width = targetWidth
    originalCanvas.height = targetHeight
    const originalCtx = originalCanvas.getContext('2d')
    if (!originalCtx) return
    originalCtx.imageSmoothingEnabled = false
    originalCtx.clearRect(0, 0, targetWidth, targetHeight)
    originalCtx.drawImage(source, 0, 0, targetWidth, targetHeight)
  }

  outputCanvas.width = targetWidth
  outputCanvas.height = targetHeight
  const outputCtx = outputCanvas.getContext('2d')
  if (!outputCtx) return
  outputCtx.imageSmoothingEnabled = false
  outputCtx.clearRect(0, 0, targetWidth, targetHeight)

  if (styleMode === 'ascii') {
    applyPreprocessChain(
      imageData,
      brightness,
      contrast,
      highlights,
      shadows,
      blackPoint,
      whitePoint,
      gamma,
      localContrast,
      sharpness,
    )
    const chars = [...(asciiChars || '')].filter((item) => item !== '\n')
    const safeChars = chars.length > 0 ? chars : ['@', '#', 'S', '%', '?', '*', '+', ';', ':', ',', '.']
    const cellW = targetWidth / sampledWidth
    const cellH = targetHeight / sampledHeight

    outputCtx.fillStyle = asciiBackground
    outputCtx.fillRect(0, 0, targetWidth, targetHeight)
    outputCtx.fillStyle = asciiForeground
    outputCtx.textAlign = 'center'
    outputCtx.textBaseline = 'middle'
    outputCtx.font = `${Math.max(8, Math.floor(Math.min(cellW, cellH) * 0.95))}px monospace`

    for (let y = 0; y < sampledHeight; y += 1) {
      for (let x = 0; x < sampledWidth; x += 1) {
        const i = (y * sampledWidth + x) * 4
        const value = luma(imageData.data[i], imageData.data[i + 1], imageData.data[i + 2]) / 255
        const charIndex = clamp(
          Math.floor((1 - value) * (safeChars.length - 1)),
          0,
          safeChars.length - 1,
        )
        const ch = safeChars[charIndex]
        outputCtx.fillText(ch, (x + 0.5) * cellW, (y + 0.5) * cellH)
      }
    }
    return
  }

  ditherImageData(
    imageData,
    algorithm,
    palette,
    brightness,
    contrast,
    highlights,
    shadows,
    blackPoint,
    whitePoint,
    gamma,
    localContrast,
    sharpness,
  )
  tempCtx.putImageData(imageData, 0, 0)
  outputCtx.drawImage(tempCanvas, 0, 0, targetWidth, targetHeight)
}

function App() {
  const [file, setFile] = useState(null)
  const [sourceUrl, setSourceUrl] = useState('')
  const [sourceType, setSourceType] = useState('')
  const [styleMode, setStyleMode] = useState('dither')
  const [algorithm, setAlgorithm] = useState('floyd')
  const [paletteType, setPaletteType] = useState('gb4')
  const [customPalettes, setCustomPalettes] = useState(DEFAULT_CUSTOM_PALETTES)
  const [pixelSize, setPixelSize] = useState(2)
  const [brightness, setBrightness] = useState(0)
  const [contrast, setContrast] = useState(0)
  const [highlights, setHighlights] = useState(0)
  const [shadows, setShadows] = useState(0)
  const [blackPoint, setBlackPoint] = useState(0)
  const [whitePoint, setWhitePoint] = useState(255)
  const [gamma, setGamma] = useState(1)
  const [localContrast, setLocalContrast] = useState(0)
  const [sharpness, setSharpness] = useState(0)
  const [asciiChars, setAsciiChars] = useState('@#S%?*+;:,.')
  const [asciiForeground, setAsciiForeground] = useState('#9bbc0f')
  const [asciiBackground, setAsciiBackground] = useState('#0f380f')
  const [maxSize, setMaxSize] = useState('720')
  const [isDragging, setIsDragging] = useState(false)
  const [videoOutputFormat, setVideoOutputFormat] = useState('webm')
  const [videoProgress, setVideoProgress] = useState(0)
  const [videoStatus, setVideoStatus] = useState('')
  const [isProcessingVideo, setIsProcessingVideo] = useState(false)
  const [videoDownloadUrl, setVideoDownloadUrl] = useState('')
  const [videoMimeType, setVideoMimeType] = useState('')
  const [videoError, setVideoError] = useState('')

  const originalCanvasRef = useRef(null)
  const resultCanvasRef = useRef(null)
  const sourceImageRef = useRef(null)
  const sourceVideoRef = useRef(null)
  const fileInputRef = useRef(null)

  const paletteHex = customPalettes[paletteType] ?? DEFAULT_CUSTOM_PALETTES.gb4
  const palette = useMemo(() => getPalette(paletteType, paletteHex), [paletteHex, paletteType])
  const numericMaxSize = Number(maxSize)
  const isImage = sourceType === 'image'
  const isVideo = sourceType === 'video'

  useEffect(() => {
    return () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl)
      if (videoDownloadUrl) URL.revokeObjectURL(videoDownloadUrl)
    }
  }, [sourceUrl, videoDownloadUrl])

  useEffect(() => {
    if (blackPoint >= whitePoint) {
      if (blackPoint >= 254) setBlackPoint(254)
      setWhitePoint(clamp(blackPoint + 1, 1, 255))
    }
  }, [blackPoint, whitePoint])

  const renderImagePreview = useCallback(() => {
    if (!isImage || !sourceImageRef.current || !originalCanvasRef.current || !resultCanvasRef.current) return
    const image = sourceImageRef.current
    if (!image.naturalWidth || !image.naturalHeight) return
    drawProcessedFrame(image, originalCanvasRef.current, resultCanvasRef.current, {
      maxSize: numericMaxSize,
      pixelSize,
      palette,
      algorithm,
      brightness,
      contrast,
      highlights,
      shadows,
      blackPoint,
      whitePoint,
      gamma,
      localContrast,
      sharpness,
      styleMode,
      asciiChars,
      asciiForeground,
      asciiBackground,
    })
  }, [algorithm, asciiBackground, asciiChars, asciiForeground, blackPoint, brightness, contrast, gamma, highlights, isImage, localContrast, numericMaxSize, palette, pixelSize, shadows, sharpness, styleMode, whitePoint])

  const renderVideoFirstFrame = useCallback(async () => {
    if (!isVideo || !sourceVideoRef.current || !originalCanvasRef.current || !resultCanvasRef.current) return
    const video = sourceVideoRef.current
    if (video.readyState < 2) {
      await new Promise((resolve) => {
        video.addEventListener('loadeddata', () => resolve(), { once: true })
      })
    }
    if (video.currentTime !== 0) {
      await new Promise((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked)
          resolve()
        }
        video.addEventListener('seeked', onSeeked)
        video.currentTime = 0
      })
    }
    drawProcessedFrame(video, originalCanvasRef.current, resultCanvasRef.current, {
      maxSize: numericMaxSize,
      pixelSize,
      palette,
      algorithm,
      brightness,
      contrast,
      highlights,
      shadows,
      blackPoint,
      whitePoint,
      gamma,
      localContrast,
      sharpness,
      styleMode,
      asciiChars,
      asciiForeground,
      asciiBackground,
    })
  }, [algorithm, asciiBackground, asciiChars, asciiForeground, blackPoint, brightness, contrast, gamma, highlights, isVideo, localContrast, numericMaxSize, palette, pixelSize, shadows, sharpness, styleMode, whitePoint])

  useEffect(() => {
    if (isImage) renderImagePreview()
  }, [isImage, renderImagePreview, sourceUrl])

  useEffect(() => {
    if (isVideo) {
      renderVideoFirstFrame()
    }
  }, [isVideo, renderVideoFirstFrame, sourceUrl])

  const resetVideoOutput = () => {
    setVideoProgress(0)
    setVideoStatus('')
    setVideoError('')
    if (videoDownloadUrl) {
      URL.revokeObjectURL(videoDownloadUrl)
      setVideoDownloadUrl('')
      setVideoMimeType('')
    }
  }

  const setPickedFile = (pickedFile) => {
    if (!pickedFile) return
    const imageType = IMAGE_TYPES.includes(pickedFile.type)
    const videoType = VIDEO_TYPES.includes(pickedFile.type)
    if (!imageType && !videoType) {
      setVideoError('不支持该文件格式，请选择 jpg/png/webp/mp4/mov/webm。')
      return
    }
    setVideoError('')
    resetVideoOutput()
    setFile(pickedFile)
    if (sourceUrl) URL.revokeObjectURL(sourceUrl)
    setSourceUrl(URL.createObjectURL(pickedFile))
    setSourceType(imageType ? 'image' : 'video')
  }

  const onFileInputChange = (event) => {
    const pickedFile = event.target.files?.[0]
    setPickedFile(pickedFile)
  }

  const onDrop = (event) => {
    event.preventDefault()
    setIsDragging(false)
    const droppedFile = event.dataTransfer.files?.[0]
    setPickedFile(droppedFile)
  }

  const onDownloadImage = () => {
    if (!resultCanvasRef.current) return
    const link = document.createElement('a')
    link.download = `dither-${Date.now()}.png`
    link.href = resultCanvasRef.current.toDataURL('image/png')
    link.click()
  }

  const getMediaRecorderConfig = (format) => {
    const candidates = format === 'mp4'
      ? ['video/mp4;codecs=h264,aac', 'video/mp4']
      : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    for (const type of candidates) {
      if (MediaRecorder.isTypeSupported(type)) {
        return { mimeType: type, extension: format }
      }
    }
    return null
  }

  const processVideo = async () => {
    const video = sourceVideoRef.current
    const outputCanvas = resultCanvasRef.current
    if (!video || !outputCanvas || !isVideo) return

    resetVideoOutput()
    const recorderConfig = getMediaRecorderConfig(videoOutputFormat)
    if (!recorderConfig) {
      setVideoError(`${videoOutputFormat.toUpperCase()} 当前浏览器不支持导出，请切换格式。`)
      return
    }
    setIsProcessingVideo(true)
    setVideoStatus('准备视频处理...')
    setVideoProgress(0)

    await new Promise((resolve) => {
      if (video.readyState >= 2) resolve()
      else video.onloadeddata = () => resolve()
    })

    const fps = 30
    const stream = outputCanvas.captureStream(fps)
    const chunks = []
    const recorder = new MediaRecorder(stream, { mimeType: recorderConfig.mimeType })
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) chunks.push(event.data)
    }

    const done = new Promise((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorderConfig.mimeType })
        const url = URL.createObjectURL(blob)
        setVideoDownloadUrl(url)
        setVideoMimeType(recorderConfig.mimeType)
        resolve()
      }
    })

    video.currentTime = 0
    video.muted = true
    video.playbackRate = 1
    video.playsInline = true

    let frameHandle = null
    const drawFrame = () => {
      drawProcessedFrame(video, null, outputCanvas, {
        maxSize: numericMaxSize,
        pixelSize,
        palette,
        algorithm,
        brightness,
        contrast,
        highlights,
        shadows,
        blackPoint,
        whitePoint,
        gamma,
        localContrast,
        sharpness,
        styleMode,
        asciiChars,
        asciiForeground,
        asciiBackground,
      })
      const duration = video.duration || 0
      if (duration > 0) {
        setVideoProgress(clamp((video.currentTime / duration) * 100, 0, 100))
      }
      if (typeof video.requestVideoFrameCallback === 'function') {
        frameHandle = video.requestVideoFrameCallback(drawFrame)
      }
    }

    if (typeof video.requestVideoFrameCallback === 'function') {
      frameHandle = video.requestVideoFrameCallback(drawFrame)
    } else {
      const fallbackDraw = () => {
        drawFrame()
        frameHandle = requestAnimationFrame(fallbackDraw)
      }
      frameHandle = requestAnimationFrame(fallbackDraw)
    }

    try {
      recorder.start(200)
      setVideoStatus('处理中，请等待...')
      await video.play()
      await new Promise((resolve) => {
        video.onended = () => resolve()
      })
      recorder.stop()
      await done
      setVideoProgress(100)
      setVideoStatus('处理完成，可下载。')
    } catch {
      setVideoError('视频处理失败，请重试。')
      setVideoStatus('')
    } finally {
      if (typeof video.cancelVideoFrameCallback === 'function' && typeof frameHandle === 'number') {
        video.cancelVideoFrameCallback(frameHandle)
      } else if (typeof frameHandle === 'number') {
        cancelAnimationFrame(frameHandle)
      }
      setIsProcessingVideo(false)
    }
  }

  const onChangePaletteColor = (index, value) => {
    setCustomPalettes((prev) => ({
      ...prev,
      [paletteType]: (prev[paletteType] ?? []).map((item, i) => (i === index ? value : item)),
    }))
  }

  return (
    <main className="app">
      <header className="header">
        <h1>Dither 风格预处理工具</h1>
        <p>{FILE_HINT}</p>
      </header>

      <section className="panel upload-panel">
        <div
          className={`dropzone ${isDragging ? 'is-dragging' : ''}`}
          onDragOver={(event) => {
            event.preventDefault()
            setIsDragging(true)
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={onDrop}
          onClick={() => fileInputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              fileInputRef.current?.click()
            }
          }}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept={ACCEPT_TYPES}
            onChange={onFileInputChange}
            hidden
          />
          <p>拖拽文件到这里，或点击选择</p>
          <span>{file ? `已选择：${file.name}` : FILE_HINT}</span>
        </div>
      </section>

      <section className="panel controls">
        <label>
          风格
          <select value={styleMode} onChange={(event) => setStyleMode(event.target.value)}>
            {STYLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        {styleMode === 'dither' && (
          <>
        <label>
          抖动算法
          <select value={algorithm} onChange={(event) => setAlgorithm(event.target.value)}>
            {ALGO_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          调色板
          <select value={paletteType} onChange={(event) => setPaletteType(event.target.value)}>
            {PALETTE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
          </>
        )}
        <label>
          像素块大小：{pixelSize}
          <input
            type="range"
            min="1"
            max="12"
            value={pixelSize}
            onChange={(event) => setPixelSize(Number(event.target.value))}
          />
        </label>
        <label>
          最大尺寸
          <select value={maxSize} onChange={(event) => setMaxSize(event.target.value)}>
            {MAX_SIZE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>{option.label}</option>
            ))}
          </select>
        </label>
        <label>
          亮度：{brightness}
          <input
            type="range"
            min="-100"
            max="100"
            value={brightness}
            onChange={(event) => setBrightness(Number(event.target.value))}
          />
        </label>
        <label>
          对比度：{contrast}
          <input
            type="range"
            min="-100"
            max="100"
            value={contrast}
            onChange={(event) => setContrast(Number(event.target.value))}
          />
        </label>
        <label>
          高光：{highlights}
          <input
            type="range"
            min="-100"
            max="100"
            value={highlights}
            onChange={(event) => setHighlights(Number(event.target.value))}
          />
        </label>
        <label>
          阴影：{shadows}
          <input
            type="range"
            min="-100"
            max="100"
            value={shadows}
            onChange={(event) => setShadows(Number(event.target.value))}
          />
        </label>
        <label>
          黑场：{blackPoint}
          <input
            type="range"
            min="0"
            max="254"
            value={blackPoint}
            onChange={(event) => setBlackPoint(Number(event.target.value))}
          />
        </label>
        <label>
          白场：{whitePoint}
          <input
            type="range"
            min="1"
            max="255"
            value={whitePoint}
            onChange={(event) => setWhitePoint(Number(event.target.value))}
          />
        </label>
        <label>
          Gamma：{gamma.toFixed(2)}
          <input
            type="range"
            min="0.5"
            max="2.5"
            step="0.01"
            value={gamma}
            onChange={(event) => setGamma(Number(event.target.value))}
          />
        </label>
        <label>
          局部对比度：{localContrast}
          <input
            type="range"
            min="-100"
            max="100"
            value={localContrast}
            onChange={(event) => setLocalContrast(Number(event.target.value))}
          />
        </label>
        <label>
          清晰度：{sharpness}
          <input
            type="range"
            min="-100"
            max="100"
            value={sharpness}
            onChange={(event) => setSharpness(Number(event.target.value))}
          />
        </label>
      </section>

      {styleMode === 'dither' && Boolean(customPalettes[paletteType]) && (
        <section className="panel gb-colors">
          <h2>调色板自定义</h2>
          <div className="gb-color-grid">
            {paletteHex.map((hex, index) => (
              <label key={index}>
                色阶 {index + 1}
                <input
                  type="color"
                  value={hex}
                  onChange={(event) => onChangePaletteColor(index, event.target.value)}
                />
              </label>
            ))}
          </div>
        </section>
      )}

      {styleMode === 'ascii' && (
        <section className="panel gb-colors">
          <h2>ASCII 设置</h2>
          <div className="ascii-controls">
            <label>
              字符序列（从深到浅）
              <input
                type="text"
                value={asciiChars}
                onChange={(event) => setAsciiChars(event.target.value)}
                placeholder="@#S%?*+;:,. "
              />
            </label>
            <label>
              前景色
              <input
                type="color"
                value={asciiForeground}
                onChange={(event) => setAsciiForeground(event.target.value)}
              />
            </label>
            <label>
              背景色
              <input
                type="color"
                value={asciiBackground}
                onChange={(event) => setAsciiBackground(event.target.value)}
              />
            </label>
          </div>
        </section>
      )}

      <section className="preview-grid">
        <div className="panel">
          <h2>原始预览</h2>
          {isVideo ? (
            <canvas ref={originalCanvasRef} className="preview-canvas" />
          ) : (
            <>
              <img
                ref={sourceImageRef}
                src={sourceUrl}
                alt=""
                className="hidden-image"
                onLoad={renderImagePreview}
              />
              <canvas ref={originalCanvasRef} className="preview-canvas" />
            </>
          )}
        </div>

        <div className="panel">
          <h2>处理后预览</h2>
          <canvas ref={resultCanvasRef} className="preview-canvas" />
          {isImage && sourceUrl && (
            <button onClick={onDownloadImage} className="action-button">
              下载 PNG
            </button>
          )}
        </div>
      </section>

      {isVideo && sourceUrl && (
        <section className="panel video-actions">
          <h2>视频处理</h2>
          <p>已提取第一帧用于实时预览。处理会逐帧执行并保持时长不变，文件越大等待越久。</p>
          <video
            ref={sourceVideoRef}
            src={sourceUrl}
            controls
            className="preview-media"
            preload="auto"
            onLoadedData={renderVideoFirstFrame}
          />
          <label>
            导出格式
            <select value={videoOutputFormat} onChange={(event) => setVideoOutputFormat(event.target.value)}>
              {VIDEO_FORMAT_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </label>
          <button className="action-button" onClick={processVideo} disabled={isProcessingVideo}>
            {isProcessingVideo ? '处理中...' : '开始处理并导出'}
          </button>
          {isProcessingVideo && (
            <div className="progress-wrap">
              <progress value={videoProgress} max="100" />
              <span>{videoProgress.toFixed(1)}%</span>
            </div>
          )}
          {videoStatus && <p className="status-text">{videoStatus}</p>}
          {videoError && <p className="error-text">{videoError}</p>}
          {videoDownloadUrl && (
            <a
              className="action-button link-button"
              href={videoDownloadUrl}
              download={`dither-video.${videoMimeType.includes('mp4') ? 'mp4' : 'webm'}`}
            >
              下载处理后视频
            </a>
          )}
        </section>
      )}

      {!sourceUrl && (
        <section className="panel empty">
          <p>上传图片可实时预览并下载 PNG；上传视频可逐帧处理并导出。</p>
        </section>
      )}
    </main>
  )
}

export default App
