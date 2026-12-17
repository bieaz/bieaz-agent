import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { ArtifactWriteResult } from '@crawler-agent/core/index.js'
import { ArtifactStoreError } from './errors.js'

const artifactRefPattern = /^\.artifacts\/sha256\/([0-9a-f]{2})\/([0-9a-f]{64})\.txt$/
const artifactRootDirectory = '.artifacts'
const artifactHashDirectory = 'sha256'
const artifactPrefixPattern = /^[0-9a-f]{2}$/
const artifactFileNamePattern = /^([0-9a-f]{64})\.txt$/

interface ParsedArtifactRef {
  readonly ref: string
  readonly prefix: string
  readonly digest: string
}

export async function putArtifact(rootDir: string, content: string): Promise<ArtifactWriteResult> {
  if (content.length === 0) {
    throw new ArtifactStoreError('empty-artifact', 'artifact content must not be empty')
  }

  try {
    await mkdir(rootDir, { recursive: true })
  } catch (cause) {
    throw new ArtifactStoreError('write-failed', 'failed to create artifact root', { cause })
  }

  const digest = normalizedDigest(content)
  const prefix = digest.slice(0, 2)
  const ref = artifactRef(prefix, digest)
  const targetPath = artifactPath(rootDir, digest)
  await ensureArtifactDirectories(rootDir, prefix, true)

  const existingContent = await readExistingArtifactFile(targetPath, 'write-failed')
  if (existingContent !== undefined) {
    return reuseExistingArtifact(ref, digest, existingContent)
  }

  const temporaryPath = join(dirname(targetPath), `.${digest}.${randomUUID()}.tmp`)
  try {
    await writeFile(temporaryPath, content, { encoding: 'utf8', flag: 'wx' })
    const racedContent = await readExistingArtifactFile(targetPath, 'write-failed')
    if (racedContent !== undefined) {
      await rm(temporaryPath, { force: true })
      return reuseExistingArtifact(ref, digest, racedContent)
    }
    await rename(temporaryPath, targetPath)
  } catch (cause) {
    await rm(temporaryPath, { force: true }).catch(() => undefined)
    if (cause instanceof ArtifactStoreError) {
      throw cause
    }
    throw new ArtifactStoreError('write-failed', `failed to write artifact ${ref}`, { cause })
  }

  return artifactWriteResult(ref, content, 'created', 'new-content')
}

export async function getArtifact(rootDir: string, ref: string): Promise<string> {
  const parsed = parseArtifactRef(ref)
  const parentsExist = await ensureArtifactDirectories(rootDir, parsed.prefix, false)
  if (!parentsExist) {
    throw new ArtifactStoreError('read-failed', `artifact not found: ${ref}`)
  }

  const content = await readExistingArtifactFile(
    artifactPath(rootDir, parsed.digest),
    'read-failed',
  )
  if (content === undefined) {
    throw new ArtifactStoreError('read-failed', `artifact not found: ${ref}`)
  }
  if (content.length === 0) {
    throw new ArtifactStoreError('empty-artifact', `artifact is empty: ${ref}`)
  }
  return content
}

export async function listArtifactRefs(rootDir: string): Promise<readonly string[]> {
  const artifactDirectory = join(rootDir, artifactRootDirectory)
  if (!(await inspectArtifactDirectory(artifactDirectory))) {
    return []
  }
  const hashDirectory = join(artifactDirectory, artifactHashDirectory)
  if (!(await inspectArtifactDirectory(hashDirectory))) {
    return []
  }

  let prefixEntries
  try {
    prefixEntries = await readdir(hashDirectory, { withFileTypes: true })
  } catch (cause) {
    if (isFileNotFound(cause)) {
      return []
    }
    throw new ArtifactStoreError('read-failed', 'failed to list artifacts', { cause })
  }

  const refs: string[] = []
  for (const prefixEntry of prefixEntries) {
    if (!prefixEntry.isDirectory() || !artifactPrefixPattern.test(prefixEntry.name)) {
      continue
    }
    const prefixDirectory = join(hashDirectory, prefixEntry.name)
    let fileEntries
    try {
      fileEntries = await readdir(prefixDirectory, { withFileTypes: true })
    } catch (cause) {
      if (isFileNotFound(cause)) {
        continue
      }
      throw new ArtifactStoreError('read-failed', 'failed to list artifacts', { cause })
    }
    for (const fileEntry of fileEntries) {
      if (!fileEntry.isFile()) {
        continue
      }
      const match = artifactFileNamePattern.exec(fileEntry.name)
      const digest = match?.[1]
      if (digest === undefined || digest.slice(0, 2) !== prefixEntry.name) {
        continue
      }
      refs.push(artifactRef(prefixEntry.name, digest))
    }
  }
  return refs.sort()
}

export async function removeArtifact(rootDir: string, ref: string): Promise<void> {
  const parsed = parseArtifactRef(ref)
  if (!(await ensureArtifactDirectories(rootDir, parsed.prefix, false))) {
    return
  }
  const targetPath = artifactPath(rootDir, parsed.digest)
  try {
    const info = await lstat(targetPath)
    if (!info.isFile() || info.isSymbolicLink()) {
      throw new ArtifactStoreError('not-regular-file', `artifact is not a regular file: ${ref}`)
    }
    await rm(targetPath)
  } catch (cause) {
    if (isFileNotFound(cause)) {
      return
    }
    if (cause instanceof ArtifactStoreError) {
      throw cause
    }
    throw new ArtifactStoreError('write-failed', `failed to remove artifact ${ref}`, { cause })
  }
}

async function ensureArtifactDirectories(
  rootDir: string,
  prefix: string,
  create: boolean,
): Promise<boolean> {
  let current = rootDir
  for (const segment of [artifactRootDirectory, artifactHashDirectory, prefix]) {
    current = join(current, segment)
    try {
      const info = await lstat(current)
      if (!info.isDirectory() || info.isSymbolicLink()) {
        throw new ArtifactStoreError(
          'not-regular-file',
          `artifact directory contains a non-directory entry: ${current}`,
        )
      }
    } catch (cause) {
      if (isFileNotFound(cause)) {
        if (!create) {
          return false
        }
        try {
          await mkdir(current)
        } catch (mkdirCause) {
          throw new ArtifactStoreError('write-failed', 'failed to create artifact directory', {
            cause: mkdirCause,
          })
        }
        continue
      }
      if (cause instanceof ArtifactStoreError) {
        throw cause
      }
      throw new ArtifactStoreError(
        create ? 'write-failed' : 'read-failed',
        'failed to inspect artifact directory',
        { cause },
      )
    }
  }
  return true
}

async function inspectArtifactDirectory(path: string): Promise<boolean> {
  try {
    const info = await lstat(path)
    if (!info.isDirectory() || info.isSymbolicLink()) {
      throw new ArtifactStoreError(
        'not-regular-file',
        `artifact directory path is not a regular directory: ${path}`,
      )
    }
    return true
  } catch (cause) {
    if (isFileNotFound(cause)) {
      return false
    }
    if (cause instanceof ArtifactStoreError) {
      throw cause
    }
    throw new ArtifactStoreError('read-failed', 'failed to inspect artifact directory', { cause })
  }
}

async function readExistingArtifactFile(
  path: string,
  failureCode: 'read-failed' | 'write-failed',
): Promise<string | undefined> {
  let info
  try {
    info = await lstat(path)
  } catch (cause) {
    if (isFileNotFound(cause)) {
      return undefined
    }
    throw new ArtifactStoreError(failureCode, 'failed to inspect artifact file', { cause })
  }
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new ArtifactStoreError('not-regular-file', 'artifact path is not a regular file')
  }
  try {
    return await readFile(path, 'utf8')
  } catch (cause) {
    throw new ArtifactStoreError(
      failureCode,
      failureCode === 'read-failed' ? 'failed to read artifact' : 'failed to verify artifact',
      { cause },
    )
  }
}

function reuseExistingArtifact(ref: string, digest: string, content: string): ArtifactWriteResult {
  if (normalizedDigest(content) !== digest) {
    throw new ArtifactStoreError(
      'dedupe-conflict',
      `existing artifact content does not match its content address: ${ref}`,
    )
  }
  return artifactWriteResult(ref, content, 'deduped', 'same-content-hash')
}

function artifactWriteResult(
  ref: string,
  content: string,
  status: ArtifactWriteResult['status'],
  dedupeReason: ArtifactWriteResult['dedupeReason'],
): ArtifactWriteResult {
  const bytes = Buffer.byteLength(content, 'utf8')
  return {
    ref,
    bytes,
    estimatedTokens: Math.ceil(bytes / 4),
    status,
    dedupeReason,
  }
}

function parseArtifactRef(ref: string): ParsedArtifactRef {
  const match = artifactRefPattern.exec(ref)
  const prefix = match?.[1]
  const digest = match?.[2]
  if (prefix === undefined || digest === undefined || digest.slice(0, 2) !== prefix) {
    throw new ArtifactStoreError(
      'invalid-ref',
      `invalid artifact reference: ${JSON.stringify(ref)}`,
    )
  }
  return { ref, prefix, digest }
}

function artifactPath(rootDir: string, digest: string): string {
  return join(
    rootDir,
    artifactRootDirectory,
    artifactHashDirectory,
    digest.slice(0, 2),
    `${digest}.txt`,
  )
}

function artifactRef(prefix: string, digest: string): string {
  return `${artifactRootDirectory}/${artifactHashDirectory}/${prefix}/${digest}.txt`
}

function normalizedDigest(content: string): string {
  return createHash('sha256')
    .update(content.normalize('NFC').replace(/\r\n?/g, '\n'), 'utf8')
    .digest('hex')
}

function isFileNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { readonly code?: unknown }).code === 'ENOENT'
  )
}
