import { createHash } from 'node:crypto'
import {
  classifyPageQuality,
  classifyStructuredContentQuality,
  type PageQuality,
} from './page-quality.js'
import { extractContent } from './extract.js'
import { parseLinks } from './parse.js'
import {
  buildSegmentIndex,
  emptySegmentIndex,
  recoverSegmentHtml,
  type Segment,
  type SegmentIndex,
} from './segment-index.js'
import { detectContentKind, projectStructuredContent } from './structured-content.js'
import type {
  FetchedLink,
  FetchedPage,
  StructuredContentSummary,
  WebFetchContentKind,
  WebFetchDiagnostics,
  WebFetchRedirectHop,
  WebFetchResponseMetadata,
} from './types.js'

const DEFAULT_MAX_ENTRIES = 16
const DEFAULT_MAX_BYTES = 32_000_000

export interface PageSnapshotFetchRequest {
  readonly url: string
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly maxRedirects?: number
  readonly allowPartial?: boolean
}

export type PageSnapshotLoader = (request: PageSnapshotFetchRequest) => Promise<FetchedPage>

export interface PageSnapshot {
  readonly snapshotId: string
  readonly finalUrl: string
  readonly status: number
  readonly contentType?: string
  readonly contentLength?: number
  readonly title?: string
  readonly description?: string
  readonly ogTitle?: string
  readonly ogImage?: string
  readonly text: string
  readonly links: readonly FetchedLink[]
  readonly artifactRef?: string
  readonly contentFingerprint?: string
  readonly contentDigest?: string
  readonly contentKind: WebFetchContentKind
  readonly partial?: boolean
  readonly truncated?: boolean
  readonly truncationReason?: string
  readonly structuredSummary?: StructuredContentSummary
  readonly redirects: readonly string[]
  readonly redirectHops?: readonly WebFetchRedirectHop[]
  readonly responseMetadata?: WebFetchResponseMetadata
  readonly diagnostics?: WebFetchDiagnostics
  readonly pageQuality: PageQuality
  readonly segmentIndex: SegmentIndex
}

export interface PageSnapshotCacheOptions {
  readonly maxEntries?: number
  readonly maxBytes?: number
}

export interface PageSnapshotCacheStatistics {
  readonly entries: number
  readonly bytes: number
}

export type PageSnapshotRecovery =
  | {
      readonly kind: 'index'
      readonly snapshot: PageSnapshot
    }
  | {
      readonly kind: 'segment'
      readonly snapshot: PageSnapshot
      readonly segment: Segment
      readonly html: string
    }

interface CacheEntry {
  readonly key: string
  readonly snapshot: PageSnapshot
  readonly rawHtml: string
  readonly bytes: number
}

export class PageSnapshotCache {
  private readonly maxEntries: number
  private readonly maxBytes: number
  private readonly entries = new Map<string, CacheEntry>()
  private readonly inFlight = new Map<string, Promise<PageSnapshot>>()
  private totalBytes = 0
  private generation = 0

  constructor(options: PageSnapshotCacheOptions = {}) {
    this.maxEntries = normalizeCapacity(options.maxEntries, DEFAULT_MAX_ENTRIES)
    this.maxBytes = normalizeCapacity(options.maxBytes, DEFAULT_MAX_BYTES)
  }

  async getOrFetch(
    request: PageSnapshotFetchRequest,
    loader: PageSnapshotLoader,
  ): Promise<PageSnapshot> {
    const normalizedRequest = normalizeRequest(request)
    const key = snapshotKey(normalizedRequest)
    const cached = this.entries.get(key)
    if (cached !== undefined) {
      this.refresh(key, cached)
      return cached.snapshot
    }

    const pending = this.inFlight.get(key)
    if (pending !== undefined) {
      return pending
    }

    const generation = this.generation
    const loadPromise = (async () => {
      const page = await loader(normalizedRequest)
      const rawHtml = page.html ?? page.body
      const contentKind = page.contentKind ?? detectContentKind(page.contentType)
      const snapshotId = snapshotIdForKey(key)
      const segmentIndex =
        contentKind === 'html'
          ? buildSegmentIndex({ html: rawHtml, snapshotId })
          : emptySegmentIndex()
      const snapshot = createSnapshot(
        page,
        normalizedRequest,
        snapshotId,
        rawHtml,
        contentKind,
        segmentIndex,
      )
      if (this.generation === generation) {
        this.store(key, snapshot, rawHtml)
      }
      return snapshot
    })()

    this.inFlight.set(key, loadPromise)
    const cleanup = (): void => {
      if (this.inFlight.get(key) === loadPromise) {
        this.inFlight.delete(key)
      }
    }
    void loadPromise.then(cleanup, cleanup)
    return loadPromise
  }

  get(snapshotId: string): PageSnapshot | undefined {
    const entry = this.findBySnapshotId(snapshotId)
    if (entry === undefined) {
      return undefined
    }
    this.refresh(entry.key, entry)
    return entry.snapshot
  }

  getRawContent(snapshotId: string): string | undefined {
    const entry = this.findBySnapshotId(snapshotId)
    if (entry === undefined) {
      return undefined
    }
    this.refresh(entry.key, entry)
    return entry.rawHtml
  }

  getRawHtml(snapshotId: string): string | undefined {
    return this.getRawContent(snapshotId)
  }

  resolveRecoveryRef(recoveryRef: string): PageSnapshotRecovery | undefined {
    const indexMatch = /^snapshot:([^#]+)#index$/u.exec(recoveryRef)
    if (indexMatch !== null) {
      const snapshotId = indexMatch[1]
      if (snapshotId === undefined) {
        return undefined
      }
      const entry = this.findBySnapshotId(snapshotId)
      if (entry === undefined) {
        return undefined
      }
      this.refresh(entry.key, entry)
      return {
        kind: 'index',
        snapshot: entry.snapshot,
      }
    }

    const match = /^snapshot:([^#]+)#segment=(.+)$/u.exec(recoveryRef)
    if (match === null) {
      return undefined
    }
    const snapshotId = match[1]
    const segmentId = match[2]
    if (snapshotId === undefined || segmentId === undefined) {
      return undefined
    }
    const entry = this.findBySnapshotId(snapshotId)
    if (entry === undefined) {
      return undefined
    }
    const segment = entry.snapshot.segmentIndex.segments.find(
      (candidate) => candidate.id === segmentId,
    )
    if (segment === undefined) {
      return undefined
    }
    this.refresh(entry.key, entry)
    return {
      kind: 'segment',
      snapshot: entry.snapshot,
      segment,
      html: recoverSegmentHtml(entry.rawHtml, segment),
    }
  }

  statistics(): PageSnapshotCacheStatistics {
    return { entries: this.entries.size, bytes: this.totalBytes }
  }

  clear(): void {
    this.generation += 1
    this.entries.clear()
    this.inFlight.clear()
    this.totalBytes = 0
  }

  private findBySnapshotId(snapshotId: string): CacheEntry | undefined {
    for (const entry of this.entries.values()) {
      if (entry.snapshot.snapshotId === snapshotId) {
        return entry
      }
    }
    return undefined
  }

  private refresh(key: string, entry: CacheEntry): void {
    if (this.entries.get(key) !== entry) {
      return
    }
    this.entries.delete(key)
    this.entries.set(key, entry)
  }

  private store(key: string, snapshot: PageSnapshot, rawHtml: string): void {
    const bytes = Buffer.byteLength(rawHtml, 'utf8')
    const previous = this.entries.get(key)
    if (previous !== undefined) {
      this.entries.delete(key)
      this.totalBytes -= previous.bytes
    }
    this.entries.set(key, { key, snapshot, rawHtml, bytes })
    this.totalBytes += bytes

    while (
      this.entries.size > 0 &&
      (this.entries.size > this.maxEntries || this.totalBytes > this.maxBytes)
    ) {
      const oldest = this.entries.entries().next()
      if (oldest.done === true) {
        break
      }
      const [oldestKey, oldestEntry] = oldest.value
      this.entries.delete(oldestKey)
      this.totalBytes = Math.max(0, this.totalBytes - oldestEntry.bytes)
    }
  }
}

function normalizeRequest(request: PageSnapshotFetchRequest): PageSnapshotFetchRequest {
  return {
    url: normalizeSnapshotUrl(request.url),
    ...(request.maxBytes === undefined ? {} : { maxBytes: request.maxBytes }),
    ...(request.timeoutMs === undefined ? {} : { timeoutMs: request.timeoutMs }),
    ...(request.maxRedirects === undefined ? {} : { maxRedirects: request.maxRedirects }),
    ...(request.allowPartial === undefined ? {} : { allowPartial: request.allowPartial }),
  }
}

function normalizeSnapshotUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  try {
    const url = new URL(trimmed)
    url.hash = ''
    return url.toString()
  } catch {
    const hashIndex = trimmed.indexOf('#')
    return hashIndex >= 0 ? trimmed.slice(0, hashIndex) : trimmed
  }
}

function snapshotKey(request: PageSnapshotFetchRequest): string {
  return JSON.stringify([
    request.url,
    request.maxBytes ?? null,
    request.timeoutMs ?? null,
    request.maxRedirects ?? null,
    request.allowPartial ?? null,
  ])
}

function snapshotIdForKey(key: string): string {
  return `snap_${createHash('sha256').update(key, 'utf8').digest('hex').slice(0, 24)}`
}

function createSnapshot(
  page: FetchedPage,
  request: PageSnapshotFetchRequest,
  snapshotId: string,
  rawHtml: string,
  contentKind: WebFetchContentKind,
  segmentIndex: SegmentIndex,
): PageSnapshot {
  const finalUrl = normalizeSnapshotUrl(page.finalUrl || request.url)
  const maxParseLength = Math.max(1_000_000, rawHtml.length)
  const artifactRef =
    page.artifactRef !== undefined && isReadableArtifactRef(page.artifactRef)
      ? page.artifactRef
      : undefined
  const contentFingerprint =
    page.contentFingerprint ??
    (page.artifactRef !== undefined && artifactRef === undefined ? page.artifactRef : undefined)
  const text =
    page.text ??
    (contentKind === 'html'
      ? extractContent({ html: rawHtml, maxHtmlLength: maxParseLength })
      : projectStructuredContent(contentKind, rawHtml).text)
  const links =
    contentKind === 'html'
      ? (page.links ??
        parseLinks({ html: rawHtml, baseUrl: finalUrl, maxHtmlLength: maxParseLength }))
      : []
  const pageQuality =
    contentKind === 'html'
      ? classifyPageQuality({ html: rawHtml, status: page.status })
      : classifyStructuredContentQuality({ status: page.status, text, kind: contentKind })
  const effectiveSegmentIndex = contentKind === 'html' ? segmentIndex : emptySegmentIndex()
  return {
    snapshotId,
    finalUrl,
    status: page.status,
    ...(page.contentType === undefined ? {} : { contentType: page.contentType }),
    ...(page.contentLength === undefined ? {} : { contentLength: page.contentLength }),
    ...(page.title === undefined ? {} : { title: page.title }),
    ...(page.description === undefined ? {} : { description: page.description }),
    ...(page.ogTitle === undefined ? {} : { ogTitle: page.ogTitle }),
    ...(page.ogImage === undefined ? {} : { ogImage: page.ogImage }),
    text,
    links,
    ...(artifactRef === undefined ? {} : { artifactRef }),
    ...(contentFingerprint === undefined ? {} : { contentFingerprint }),
    ...(page.contentDigest === undefined ? {} : { contentDigest: page.contentDigest }),
    contentKind,
    ...(page.partial === true ? { partial: true } : {}),
    ...(page.truncated === true ? { truncated: true } : {}),
    ...(page.truncationReason === undefined ? {} : { truncationReason: page.truncationReason }),
    ...(page.structuredSummary === undefined ? {} : { structuredSummary: page.structuredSummary }),
    redirects: page.redirects,
    ...(page.redirectHops === undefined ? {} : { redirectHops: page.redirectHops }),
    ...(page.responseMetadata === undefined ? {} : { responseMetadata: page.responseMetadata }),
    ...(page.diagnostics === undefined ? {} : { diagnostics: page.diagnostics }),
    pageQuality,
    segmentIndex: effectiveSegmentIndex,
  }
}

function isReadableArtifactRef(value: string): boolean {
  return value.startsWith('.artifacts/')
}

function normalizeCapacity(value: number | undefined, fallback: number): number {
  if (value === undefined || !Number.isFinite(value)) {
    return fallback
  }
  return Math.max(0, Math.floor(value))
}
