// Small inline SVG icon set (24x24, currentColor).
const I = ({ d, size = 24, fill = 'currentColor', ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} aria-hidden="true" {...rest}>
    {typeof d === 'string' ? <path d={d} /> : d}
  </svg>
);

export const IconChat = (p) => <I {...p} d="M12 3C6.5 3 2 6.9 2 11.7c0 2.5 1.2 4.7 3.2 6.3L4.5 21.5l4.1-2.1c1.1.3 2.2.5 3.4.5 5.5 0 10-3.9 10-8.7S17.5 3 12 3z" />;
export const IconGroup = (p) => <I {...p} d="M16 11a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm-8 0a3 3 0 1 0-3-3 3 3 0 0 0 3 3zm0 2c-2.3 0-7 1.2-7 3.5V19h14v-2.5C15 14.2 10.3 13 8 13zm8 0c-.3 0-.6 0-1 .1 1.2.8 2 2 2 3.4V19h6v-2.5c0-2.3-4.7-3.5-7-3.5z" />;
export const IconSearch = (p) => <I {...p} d="M15.5 14h-.8l-.3-.3A6.5 6.5 0 1 0 14 15.5l.3.3v.8l5 5 1.5-1.5-5-5zm-6 0A4.5 4.5 0 1 1 14 9.5 4.5 4.5 0 0 1 9.5 14z" />;
export const IconSend = (p) => <I {...p} d="M2 21l21-9L2 3v7l15 2-15 2z" />;
export const IconMic = (p) => <I {...p} d="M12 15a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v7a3 3 0 0 0 3 3zm5.3-3a5.3 5.3 0 0 1-10.6 0H5a7 7 0 0 0 6 6.9V22h2v-3.1a7 7 0 0 0 6-6.9z" />;
export const IconClip = (p) => <I {...p} d="M16.5 6v11.5a4 4 0 0 1-8 0V5a2.5 2.5 0 0 1 5 0v10.5a1 1 0 0 1-2 0V6H10v9.5a2.5 2.5 0 0 0 5 0V5a4 4 0 0 0-8 0v12.5a5.5 5.5 0 0 0 11 0V6z" />;
export const IconPhone = (p) => <I {...p} d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2a1 1 0 0 1 1-.2 11.4 11.4 0 0 0 3.6.6 1 1 0 0 1 1 1V20a1 1 0 0 1-1 1A17 17 0 0 1 3 4a1 1 0 0 1 1-1h3.5a1 1 0 0 1 1 1c0 1.3.2 2.5.6 3.6a1 1 0 0 1-.3 1z" />;
export const IconVideo = (p) => <I {...p} d="M17 10.5V7a1 1 0 0 0-1-1H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4v-11z" />;
export const IconVideoOff = (p) => <I {...p} d="M21 6.5l-4 4V7a1 1 0 0 0-1-1H9.8L21 17.2zM3.3 2 2 3.3 4.7 6H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12c.2 0 .4-.1.5-.2l3.2 3.2 1.3-1.3z" />;
export const IconMicOff = (p) => <I {...p} d="M19 11h-1.7c0 .7-.2 1.4-.4 2l1.2 1.2c.6-1 .9-2 .9-3.2zm-4 .2V5a3 3 0 0 0-6 0v.2zM4.3 3 3 4.3l6 6V11a3 3 0 0 0 4.5 2.6l1.7 1.7A5.3 5.3 0 0 1 6.7 11H5a7 7 0 0 0 6 6.9V21h2v-3.1a7 7 0 0 0 3.5-1.3l3.2 3.2 1.3-1.3z" />;
export const IconHangup = (p) => <I {...p} d="M12 9c-1.6 0-3.1.3-4.6.7v3.1a1 1 0 0 1-.6.9 11.5 11.5 0 0 0-2.7 1.9 1 1 0 0 1-1.4 0L.3 13.2a1 1 0 0 1 0-1.4C3.3 9 7.5 7.3 12 7.3s8.7 1.7 11.7 4.5a1 1 0 0 1 0 1.4l-2.4 2.4a1 1 0 0 1-1.4 0 11.3 11.3 0 0 0-2.7-1.9 1 1 0 0 1-.6-.9V9.7C15.1 9.3 13.6 9 12 9z" />;
export const IconBack = (p) => <I {...p} d="M20 11H7.8l5.6-5.6L12 4l-8 8 8 8 1.4-1.4L7.8 13H20z" />;
export const IconClose = (p) => <I {...p} d="M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12z" />;
export const IconMenu = (p) => <I {...p} d="M12 7a2 2 0 1 0-2-2 2 2 0 0 0 2 2zm0 2a2 2 0 1 0 2 2 2 2 0 0 0-2-2zm0 6a2 2 0 1 0 2 2 2 2 0 0 0-2-2z" />;
export const IconPlay = (p) => <I {...p} d="M8 5v14l11-7z" />;
export const IconPause = (p) => <I {...p} d="M6 19h4V5H6zm8-14v14h4V5z" />;
export const IconDoc = (p) => <I {...p} d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zm0 7V3.5L19.5 9z" />;
export const IconDownload = (p) => <I {...p} d="M5 20h14v-2H5zM19 9h-4V3H9v6H5l7 7z" />;
export const IconTrash = (p) => <I {...p} d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z" />;
export const IconCheck = (p) => <I {...p} size={p.size || 16} d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z" />;
export const IconDoubleCheck = (p) => (
  <I {...p} size={p.size || 16} d={<>
    <path d="M1.5 13.4 2.9 12l4.2 4.2-1.4 1.4z" />
    <path d="M7 16.2 18.6 4.6 20 6 7 19 5.6 17.6z" transform="translate(-0.5 0)" />
    <path d="M11 16.2 22.6 4.6 24 6 11 19l-1.4-1.4z" transform="translate(-1 0)" />
  </>} />
);
export const IconClock = (p) => <I {...p} size={p.size || 14} d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm4.2 14.2L11 13V7h1.5v5.2l4.5 2.7z" />;
export const IconCallIn = (p) => <I {...p} size={p.size || 16} d="M20 5.4 18.6 4 6 16.6V9H4v11h11v-2H7.4z" />;
export const IconCallOut = (p) => <I {...p} size={p.size || 16} d="M9 5v2h6.6L4 18.6 5.4 20 17 8.4V15h2V5z" />;
export const IconSmile = (p) => <I {...p} d="M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2zm-3.5 6A1.5 1.5 0 1 1 7 9.5 1.5 1.5 0 0 1 8.5 8zm7 0A1.5 1.5 0 1 1 14 9.5 1.5 1.5 0 0 1 15.5 8zM12 18a6 6 0 0 1-5.3-3.2h10.6A6 6 0 0 1 12 18z" />;
export const IconLogout = (p) => <I {...p} d="M10 17l1.4-1.4L8.8 13H20v-2H8.8l2.6-2.6L10 7l-5 5zM4 5h8V3H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h8v-2H4z" />;
export const IconPlus = (p) => <I {...p} d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6z" />;
export const IconLock = (p) => <I {...p} size={p.size || 14} d="M18 8h-1V6a5 5 0 0 0-10 0v2H6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V10a2 2 0 0 0-2-2zM9 6a3 3 0 0 1 6 0v2H9z" />;
