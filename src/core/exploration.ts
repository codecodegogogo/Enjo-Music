export type ExplorationLevel = 'gentle' | 'balanced' | 'adventurous'
export type ExplorationBasis = 'artist' | 'album' | 'genre' | 'language' | 'mood' | 'scene' | 'keyword'
export type ExplorationTags = Record<'genre' | 'language' | 'mood' | 'scene', string[]>

export const EXPLORATION_BASES = [
  { id: 'artist', label: '歌手' }, { id: 'album', label: '专辑' },
  { id: 'genre', label: '曲风' }, { id: 'language', label: '语种' },
  { id: 'mood', label: '心情' }, { id: 'scene', label: '场景' },
  { id: 'keyword', label: '关键词' },
] as const
export const EXPLORATION_TAG_OPTIONS = {
  genre: ['流行', '摇滚', '民谣', '电子', '爵士', '古典', '说唱', 'R&B/Soul', '乡村', '蓝调', '金属', '朋克', '轻音乐', 'ACG'],
  language: ['华语', '欧美', '日语', '韩语', '粤语'],
  mood: ['怀旧', '清新', '浪漫', '伤感', '治愈', '放松', '孤独', '快乐', '安静', '思念'],
  scene: ['清晨', '夜晚', '学习', '工作', '午休', '下午茶', '运动', '旅行', '散步', '驾车'],
} as const

export function normalizeExplorationBases(value: unknown): ExplorationBasis[] {
  const values = Array.isArray(value) ? value : [value]
  const selected = EXPLORATION_BASES.filter(item => values.includes(item.id)).map(item => item.id)
  return selected.length ? selected : ['artist']
}
export function normalizeExplorationTags(value: unknown): ExplorationTags {
  const raw = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return Object.fromEntries(Object.entries(EXPLORATION_TAG_OPTIONS).map(([key, options]) => [key, options.filter(option => Array.isArray(raw[key]) && (raw[key] as unknown[]).includes(option))])) as ExplorationTags
}

export const EXPLORATION_LEVELS = [
  { id: 'gentle', label: '温和', interval: 5 },
  { id: 'balanced', label: '中等', interval: 3 },
  { id: 'adventurous', label: '积极', interval: 1 },
] as const

export function explorationInterval(level: ExplorationLevel): number {
  return EXPLORATION_LEVELS.find(item => item.id === level)?.interval ?? 3
}
