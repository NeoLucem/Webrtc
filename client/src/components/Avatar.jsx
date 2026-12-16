import { initials } from '../utils.js';
import { IconGroup } from './Icons.jsx';

export default function Avatar({ name, color, size = 40, group = false, online = false }) {
  return (
    <div className="avatar" style={{ width: size, height: size, background: color || '#6b7c85', fontSize: size * 0.4 }}>
      {group ? <IconGroup size={size * 0.6} /> : initials(name)}
      {online && <span className="avatar-dot" />}
    </div>
  );
}
