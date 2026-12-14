import { Icon } from './icons'

/** Goalkeeper kits (g1…) get a glove in the corner of their thumbnail. */
export function GkBadge({ slot }: { slot: string }): JSX.Element | null {
  return slot.toLowerCase().startsWith('g') ? <span className="gk-badge" title="Guarda-redes"><Icon name="glove" size={15} /></span> : null
}
