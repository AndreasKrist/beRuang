import type { GradientPaint } from './types.ts';

/* Ready-made colors. Names are only for people; what gets used are the values. */

export interface NamedPalette { en: string; idn: string; colors: string[] }
export const PALETTES: NamedPalette[] = [
  { en: 'Studio', idn: 'Studio', colors: ['#16161A', '#FAF7F0', '#2653F5', '#FF5626', '#FFC928', '#14B87A', '#EC3D96'] },
  { en: 'Terracotta', idn: 'Terakota', colors: ['#5B2413', '#C9643B', '#E9A47F', '#F6E3D3', '#7D8F6B'] },
  { en: 'Rice field', idn: 'Sawah', colors: ['#24432F', '#4E7D5B', '#A9C27A', '#F2E3A6', '#8B5E34'] },
  { en: 'Night market', idn: 'Pasar malam', colors: ['#1B1464', '#5B3DF5', '#EC3D96', '#FF9A3C', '#FFE08A'] },
  { en: 'Sea and sand', idn: 'Laut dan pasir', colors: ['#0B3C49', '#13838F', '#7FD1C7', '#F4E4C1', '#F08A5D'] },
  { en: 'Sweet stall', idn: 'Kue basah', colors: ['#7A1247', '#EC5E9B', '#FFC2DF', '#C8E6B0', '#FFF6D6'] },
  { en: 'Coffee', idn: 'Kopi', colors: ['#2A1A12', '#6B4226', '#B98B5E', '#E8D5BC', '#F8F1E7'] },
  { en: 'Batik', idn: 'Batik', colors: ['#2C1B12', '#7B3F1D', '#C88A3A', '#EAD9B0', '#1F3A5F'] },
  { en: 'Clear sky', idn: 'Langit cerah', colors: ['#123A8C', '#2F7BFF', '#9CC9FF', '#EAF4FF', '#FFD166'] },
  { en: 'Quiet office', idn: 'Kantor tenang', colors: ['#1F2933', '#52606D', '#9AA5B1', '#E4E7EB', '#3B82A0'] },
  { en: 'Forest', idn: 'Hutan', colors: ['#10261B', '#1F5135', '#5E8C61', '#C7D9B7', '#D9A441'] },
  { en: 'Berry', idn: 'Buah beri', colors: ['#3B0F2E', '#8E1B4F', '#D94F70', '#F7B2B7', '#FCEEE9'] },
  { en: 'Retro', idn: 'Retro', colors: ['#264653', '#2A9D8F', '#E9C46A', '#F4A261', '#E76F51'] },
  { en: 'Ink on paper', idn: 'Tinta di kertas', colors: ['#16161A', '#4A4740', '#8A8577', '#E4DDCF', '#FAF7F0', '#D9361E'] },
];

type Kind = GradientPaint['type'];
const g = (type: Kind, angle: number, ...colors: string[]) => ({ type, angle, colors });
export const GRADIENTS: { type: Kind; angle: number; colors: string[] }[] = [
  g('linear', 135, '#FFC928', '#EC3D96'), g('linear', 160, '#FF9A6B', '#EC3D96', '#5B3DF5'), g('linear', 180, '#2653F5', '#9CC9FF'), g('linear', 135, '#14B87A', '#C8F0A0'),
  g('linear', 90, '#1B1464', '#5B3DF5', '#EC3D96'), g('linear', 180, '#FF5626', '#FFC928'), g('linear', 135, '#0B3C49', '#13838F', '#7FD1C7'), g('linear', 180, '#FFE0F0', '#BFD0FF'),
  g('linear', 135, '#16161A', '#4A4740'), g('linear', 180, '#FAF7F0', '#E3CFA8'), g('linear', 120, '#7A1247', '#FF9A6B'), g('linear', 180, '#10261B', '#5E8C61'),
  g('radial', 0, '#FFF6D6', '#FFC928'), g('radial', 0, '#BFD0FF', '#2653F5'), g('radial', 0, '#FFD9EA', '#EC3D96', '#5B0E2D'), g('radial', 0, '#FFFFFF', '#E4DDCF'),
  g('angular', 0, '#FF5626', '#FFC928', '#14B87A', '#2653F5', '#EC3D96', '#FF5626'), g('angular', 45, '#FFFFFF', '#8B8D94', '#FFFFFF', '#8B8D94', '#FFFFFF'), g('diamond', 0, '#FFE08A', '#FF5626'), g('linear', 45, '#FFE08A', '#FFB3D6', '#BFD0FF', '#C8F0E0'),
];
export const gradientStops = (colors: string[]): GradientPaint['stops'] => colors.map((color, i) => ({ offset: Math.round((i / (colors.length - 1)) * 1000) / 1000, color }));
