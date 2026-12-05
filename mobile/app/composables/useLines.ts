import type { LineCode, Status } from '~~/shared/types'

// Line colours as people see them on station signs
export const LINES: Record<LineCode, { name: string; bg: string; fg: string }> = {
  SP: { name: 'Sri Petaling Line', bg: '#8a1538', fg: '#ffffff' },
  AG: { name: 'Ampang Line', bg: '#e57200', fg: '#111111' },
  KJ: { name: 'Kelana Jaya Line', bg: '#d50032', fg: '#ffffff' },
  KG: { name: 'MRT Kajang Line', bg: '#047940', fg: '#ffffff' },
  PY: { name: 'MRT Putrajaya Line', bg: '#f2b705', fg: '#111111' },
  MR: { name: 'KL Monorail', bg: '#84bd00', fg: '#111111' },
  KTM: { name: 'KTM Komuter', bg: '#1964b7', fg: '#ffffff' },
  BRT: { name: 'BRT Sunway', bg: '#115740', fg: '#ffffff' },
  SA: { name: 'LRT Shah Alam Line', bg: '#2f7fc1', fg: '#ffffff' },
}

export const STATUS: Record<Status, { label: string; dot: string; text: string; bar: string }> = {
  quiet: { label: 'Quiet', dot: 'bg-emerald-400', text: 'text-emerald-600 dark:text-emerald-300', bar: 'bg-emerald-400' },
  okay: { label: 'Moving', dot: 'bg-amber-400', text: 'text-amber-600 dark:text-amber-300', bar: 'bg-amber-400' },
  busy: { label: 'Packed', dot: 'bg-rose-400', text: 'text-rose-600 dark:text-rose-300', bar: 'bg-rose-400' },
}

export const nf = new Intl.NumberFormat('en-MY')
