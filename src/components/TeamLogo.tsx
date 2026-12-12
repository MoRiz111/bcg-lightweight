import { useEffect, useState } from 'react';

interface TeamLogoProps {
  teamId?: string;
  shortName?: string;
  size?: 'sm' | 'md' | 'lg';
}

const TEAM_PALETTES: Record<
  string,
  { bg: string; ring: string; text: string }
> = {
  // 12 ICC Full Member Test Nations
  team_ind: { bg: '#1d4ed8', ring: '#f97316', text: '#ffffff' },
  team_nz: { bg: '#0f172a', ring: '#94a3b8', text: '#ffffff' },
  team_aus: { bg: '#eab308', ring: '#15803d', text: '#052e16' },
  team_eng: { bg: '#1e3a8a', ring: '#ef4444', text: '#ffffff' },
  team_sa: { bg: '#15803d', ring: '#eab308', text: '#fef08a' },
  team_wi: { bg: '#7f1d1d', ring: '#f59e0b', text: '#fef3c7' },
  team_pak: { bg: '#166534', ring: '#86efac', text: '#ffffff' },
  team_sl: { bg: '#1e40af', ring: '#eab308', text: '#fde047' },
  team_afg: { bg: '#1d4ed8', ring: '#dc2626', text: '#ffffff' },
  team_ban: { bg: '#065f46', ring: '#dc2626', text: '#ffffff' },
  team_ire: { bg: '#16a34a', ring: '#ffffff', text: '#ffffff' },
  team_zim: { bg: '#dc2626', ring: '#eab308', text: '#fef08a' },

  // 9 ICC Associate Nations
  team_ned: { bg: '#ea580c', ring: '#1d4ed8', text: '#ffffff' },
  team_sco: { bg: '#1e3a8a', ring: '#a855f7', text: '#ffffff' },
  team_usa: { bg: '#1e3a8a', ring: '#dc2626', text: '#ffffff' },
  team_nam: { bg: '#1d4ed8', ring: '#dc2626', text: '#facc15' },
  team_nep: { bg: '#dc2626', ring: '#1d4ed8', text: '#ffffff' },
  team_oma: { bg: '#dc2626', ring: '#16a34a', text: '#ffffff' },
  team_can: { bg: '#dc2626', ring: '#ffffff', text: '#ffffff' },
  team_ita: { bg: '#2563eb', ring: '#16a34a', text: '#ffffff' },
  team_uae: { bg: '#0f172a', ring: '#dc2626', text: '#ffffff' },

  // 10 IPL Franchises
  ipl_rcb: { bg: '#b91c1c', ring: '#eab308', text: '#fde047' },
  ipl_gt: { bg: '#1e293b', ring: '#38bdf8', text: '#facc15' },
  ipl_csk: { bg: '#facc15', ring: '#2563eb', text: '#1e3a8a' },
  ipl_mi: { bg: '#1d4ed8', ring: '#f59e0b', text: '#ffffff' },
  ipl_kkr: { bg: '#4c1d95', ring: '#f59e0b', text: '#fde047' },
  ipl_srh: { bg: '#ea580c', ring: '#111827', text: '#ffffff' },
  ipl_rr: { bg: '#db2777', ring: '#1d4ed8', text: '#ffffff' },
  ipl_dc: { bg: '#1d4ed8', ring: '#dc2626', text: '#ffffff' },
  ipl_pbks: { bg: '#dc2626', ring: '#cbd5e1', text: '#ffffff' },
  ipl_lsg: { bg: '#0284c7', ring: '#f97316', text: '#ffffff' },

  // 8 BBL Franchises
  bbl_str: { bg: '#0284c7', ring: '#e0f2fe', text: '#ffffff' },
  bbl_hea: { bg: '#0d9488', ring: '#facc15', text: '#ffffff' },
  bbl_hur: { bg: '#6d28d9', ring: '#c4b5fd', text: '#ffffff' },
  bbl_ren: { bg: '#dc2626', ring: '#111827', text: '#ffffff' },
  bbl_sta: { bg: '#16a34a', ring: '#bbf7d0', text: '#ffffff' },
  bbl_sco: { bg: '#ea580c', ring: '#0f172a', text: '#ffffff' },
  bbl_six: { bg: '#ec4899', ring: '#111827', text: '#ffffff' },
  bbl_thu: { bg: '#65a30d', ring: '#0f172a', text: '#ffffff' },
};

const EXTENSIONS = ['jpg', 'jpeg', 'png', 'webp'] as const;

export function TeamLogo({
  teamId = '',
  shortName = 'TM',
  size = 'md',
}: TeamLogoProps) {
  const [extIndex, setExtIndex] = useState(0);

  useEffect(() => {
    setExtIndex(0);
  }, [teamId]);

  const dims =
    size === 'sm'
      ? 'w-6 h-6 text-[9px]'
      : size === 'lg'
      ? 'w-11 h-11 text-xs'
      : 'w-8 h-8 text-[10px]';

  const label = shortName.slice(0, 4).toUpperCase();

  if (teamId && extIndex < EXTENSIONS.length) {
    const currentExt = EXTENSIONS[extIndex];
    return (
      <img
        src={`/logos/${teamId}.${currentExt}`}
        alt={label}
        title={label}
        onError={() => setExtIndex((prev) => prev + 1)}
        className={`inline-block rounded-full object-cover bg-white shrink-0 select-none shadow-sm border border-slate-700 ${dims}`}
      />
    );
  }

  const palette = TEAM_PALETTES[teamId] ?? {
    bg: '#334155',
    ring: '#10b981',
    text: '#ffffff',
  };

  return (
    <span
      className={`inline-flex items-center justify-center rounded-full font-extrabold tracking-tighter shrink-0 select-none shadow-sm ${dims}`}
      style={{
        backgroundColor: palette.bg,
        color: palette.text,
        border: `2px solid ${palette.ring}`,
      }}
      title={label}
    >
      {label}
    </span>
  );
}