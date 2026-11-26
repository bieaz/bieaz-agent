import { webSearchPresetDescriptor } from '@crawler-agent/tools-websearch/index.js'
import type { PresetDescriptor } from '@crawler-agent/tools-websearch/index.js'

export const presets = {
  websearch: webSearchPresetDescriptor,
} as const

export type PresetName = keyof typeof presets

export function getPreset(name: PresetName): PresetDescriptor<unknown> {
  const preset = presets[name]
  if (!preset) {
    throw new Error(`preset not found: ${name}`)
  }
  return preset as PresetDescriptor<unknown>
}
