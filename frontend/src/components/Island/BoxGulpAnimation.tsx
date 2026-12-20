import React from 'react';
import { motion, useReducedMotion } from 'framer-motion';

export type DropAnimPhase = 'idle' | 'hover' | 'gulp' | 'swallow' | 'digest' | 'done';

/** Backwards-compatible alias for callers that only drive hover / gulp. */
export type BoxGulpPhase = DropAnimPhase;

interface BoxGulpAnimationProps {
  phase: DropAnimPhase;
  size?: number;
  className?: string;
  /** Playback rate; every beat is stretched by 1 / speed. @default 1 */
  speed?: number;
}

const ORB_X = 24;
const ORB_Y = 27;
const SUCCESS = '#2ecc71';

/** Tiny radial sparkle ticks around the orb for the success beat. */
const SPARK_TICKS = Array.from({ length: 8 }, (_, index) => {
  const angle = (index * Math.PI) / 4 + Math.PI / 8;
  const inner = 15.8;
  const outer = index % 2 === 0 ? 19.6 : 18.2;
  return {
    x1: ORB_X + Math.cos(angle) * inner,
    y1: ORB_Y + Math.sin(angle) * inner,
    x2: ORB_X + Math.cos(angle) * outer,
    y2: ORB_Y + Math.sin(angle) * outer,
    accent: index % 2 === 0,
  };
});

/**
 * Orb-mouth gulp: opens like a round creature on hover, chomps a document on
 * gulp, bulges with swallow ripples, spins a digest ring, then shows a crisp
 * green check with sparkles. All beats are prop-driven; no timers run here.
 * MotionConfig at the root honours prefers-reduced-motion, and infinite loops
 * are disabled explicitly as well.
 */
export const BoxGulpAnimation: React.FC<BoxGulpAnimationProps> = ({
  phase,
  size = 24,
  className,
  speed = 1,
}) => {
  const reduceMotion = useReducedMotion();
  const animate = !reduceMotion;
  // Beats are authored at 1.0x; `s` maps seconds to the current speed.
  const s = (seconds: number) => (speed > 0 ? seconds / speed : seconds);
  const hovering = phase === 'hover';
  const gulping = phase === 'gulp';
  const swallowing = phase === 'swallow';
  const digesting = phase === 'digest';
  const done = phase === 'done';
  const teethVisible = hovering || gulping;

  const teethMotion = !teethVisible
    ? { opacity: 0 }
    : gulping && animate
      ? { opacity: [1, 1, 0] }
      : { opacity: 1 };
  const teethTransition =
    gulping && animate
      ? { duration: s(0.3), times: [0, 0.75, 1] }
      : { duration: s(0.12) };

  const upperJawMotion = gulping
    ? animate
      ? { rotate: [-25, 3, 0] }
      : { rotate: 0 }
    : hovering
      ? { rotate: -30 }
      : { rotate: 0 };
  const upperJawTransition = gulping
    ? { duration: animate ? s(0.3) : 0, times: [0, 0.8, 1], ease: [0.3, 0.7, 0.4, 1] as const }
    : hovering
      ? animate
        ? { type: 'spring' as const, stiffness: 320, damping: 18 }
        : { duration: 0 }
      : { duration: s(0.14), ease: [0.2, 0.9, 0.3, 1] as const };

  return (
    <span
      aria-hidden="true"
      data-box-gulp={phase}
      className={`pointer-events-none inline-flex shrink-0 items-center justify-center text-[var(--aether-accent-text)] ${
        className ?? ''
      }`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 48 48" width={size} height={size} fill="none" overflow="visible">
        {/* Ripple rings: pulsing accent rings on hover, burst rings on swallow. */}
        {animate ? (
          <>
            {hovering
              ? [0, 0.75].map((delay) => (
                  <motion.circle
                    key={`hover-ripple-${delay}`}
                    cx={ORB_X}
                    cy={ORB_Y}
                    r="14.5"
                    stroke="var(--aether-accent)"
                    strokeWidth="1.6"
                    fill="none"
                    initial={{ scale: 0.9, opacity: 0.5 }}
                    animate={{ scale: [0.9, 1.6], opacity: [0.5, 0] }}
                    transition={{ duration: s(1.5), delay: s(delay), repeat: Infinity, ease: 'easeOut' }}
                    style={{ transformOrigin: '24px 27px', transformBox: 'view-box' }}
                  />
                ))
              : null}
            {swallowing
              ? [0, 0.14].map((delay) => (
                  <motion.circle
                    key={`swallow-ripple-${delay}`}
                    cx={ORB_X}
                    cy={ORB_Y}
                    r="14.5"
                    stroke="var(--aether-accent)"
                    strokeWidth="1.8"
                    fill="none"
                    initial={{ scale: 0.92, opacity: 0.65 }}
                    animate={{ scale: [0.92, 1.55], opacity: [0.65, 0] }}
                    transition={{ duration: s(0.3), delay: s(delay), repeat: Infinity, ease: 'easeOut' }}
                    style={{ transformOrigin: '24px 27px', transformBox: 'view-box' }}
                  />
                ))
              : null}
          </>
        ) : hovering || swallowing ? (
          <circle
            cx={ORB_X}
            cy={ORB_Y}
            r="15.5"
            stroke="var(--aether-accent)"
            strokeWidth="1.5"
            opacity={swallowing ? 0.45 : 0.35}
          />
        ) : null}

        {/* Digest: compact circular progress ring spinning around the orb. */}
        {digesting ? (
          <>
            <circle
              cx={ORB_X}
              cy={ORB_Y}
              r="16.5"
              stroke="var(--aether-accent)"
              strokeOpacity="0.2"
              strokeWidth="2.2"
            />
            {animate ? (
              <motion.circle
                cx={ORB_X}
                cy={ORB_Y}
                r="16.5"
                stroke="var(--aether-accent)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeDasharray="26 78"
                initial={{ rotate: 0 }}
                animate={{ rotate: 360 }}
                transition={{ duration: s(0.85), repeat: Infinity, ease: 'linear' }}
                style={{ transformOrigin: '24px 27px', transformBox: 'view-box' }}
              />
            ) : (
              <circle
                cx={ORB_X}
                cy={ORB_Y}
                r="16.5"
                stroke="var(--aether-accent)"
                strokeWidth="2.4"
                strokeLinecap="round"
                strokeDasharray="26 78"
              />
            )}
          </>
        ) : null}

        <motion.g
          initial={false}
          animate={
            !animate
              ? { scaleX: 1, scaleY: 1 }
              : swallowing
                ? { scaleX: [1, 1.18, 0.94, 1.06, 1], scaleY: [1, 0.87, 1.07, 0.95, 1] }
                : hovering
                  ? { scaleX: [1, 1.03, 1], scaleY: [1, 1.03, 1] }
                  : done
                    ? { scaleX: [1, 1.07, 1], scaleY: [1, 1.07, 1] }
                    : { scaleX: 1, scaleY: 1 }
          }
          transition={
            !animate
              ? { duration: 0 }
              : swallowing
                ? { duration: s(0.3), times: [0, 0.25, 0.55, 0.8, 1], ease: 'easeInOut' }
                : hovering
                  ? { duration: s(1.4), repeat: Infinity, ease: 'easeInOut' }
                  : done
                    ? { duration: s(0.5), ease: 'easeOut' }
                    : { duration: s(0.14) }
          }
          style={{ transformOrigin: '24px 27px', transformBox: 'view-box' }}
        >
          {/* Mouth cavity and tongue, covered by the jaws while closed. */}
          <circle
            cx={ORB_X}
            cy={ORB_Y}
            r="12"
            fill="color-mix(in srgb, var(--aether-accent) 38%, #141116)"
          />
          <ellipse
            cx="22.8"
            cy="30.6"
            rx="5.2"
            ry="2.8"
            fill="var(--aether-accent)"
            fillOpacity="0.6"
          />

          {/* Document flies into the mouth; drawn before the jaws so it vanishes inside. */}
          <motion.g
            initial={false}
            animate={
              gulping
                ? animate
                  ? { x: [18, 3, 0], y: [-16, -2.7, 0] }
                  : { x: 0, y: 0 }
                : { x: 18, y: -16 }
            }
            transition={
              gulping
                ? { duration: animate ? s(0.3) : 0, times: [0, 0.72, 1], ease: 'easeIn' }
                : { duration: s(0.1) }
            }
          >
            <motion.g
              initial={false}
              animate={
                gulping
                  ? animate
                    ? { scale: [1, 0.62, 0.3], opacity: [1, 1, 0] }
                    : { scale: 0.3, opacity: 0 }
                  : { scale: 1, opacity: 0 }
              }
              transition={
                gulping
                  ? { duration: animate ? s(0.3) : 0.1, times: [0, 0.72, 1], ease: 'easeIn' }
                  : { duration: s(0.1) }
              }
              style={{ transformOrigin: '24px 27px', transformBox: 'view-box' }}
            >
              <path
                d="M18.5 22 Q18.5 20.5 20 20.5 H26.5 L29.5 23.5 V32 Q29.5 33.5 28 33.5 H20 Q18.5 33.5 18.5 32 Z"
                fill="var(--aether-accent)"
                fillOpacity="0.24"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinejoin="round"
              />
              <path
                d="M26.5 20.5 V23.5 H29.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinejoin="round"
              />
              <path
                d="M21 26.8 H27 M21 29.6 H26"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                opacity="0.7"
              />
            </motion.g>
          </motion.g>

          {/* Crisp speed lines trailing the incoming document. */}
          {gulping
            ? [17.5, 27, 36.5].map((y, index) => (
                <motion.line
                  key={y}
                  x1={index === 1 ? 37 : 35}
                  y1={y}
                  x2={index === 1 ? 45 : 42}
                  y2={y}
                  stroke="var(--aether-accent)"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  initial={animate ? { opacity: 0 } : false}
                  animate={animate ? { opacity: [0, 0.9, 0], x: [-3, 1, 5] } : { opacity: 0.5 }}
                  transition={{
                    duration: s(0.26),
                    delay: s(index * 0.035),
                    times: [0, 0.45, 1],
                    ease: 'easeOut',
                  }}
                />
              ))
            : null}

          {/* Upper jaw: hinged on the left so the mouth opens toward the document. */}
          <motion.g
            initial={false}
            animate={upperJawMotion}
            transition={upperJawTransition}
            style={{ transformOrigin: '11.5px 27px', transformBox: 'view-box' }}
          >
            <path
              d="M11.5 27 A12.5 12.5 0 0 1 36.5 27 Z"
              fill="var(--aether-accent)"
              fillOpacity="0.3"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <motion.path
              d="M15.8 27 H18.4 L17.1 30.3 Z M21.4 27 H24 L22.7 30.3 Z M27 27 H29.6 L28.3 30.3 Z M32.6 27 H34.8 L33.7 29.9 Z"
              fill="#ffffff"
              fillOpacity="0.94"
              stroke="#ffffff"
              strokeOpacity="0.85"
              strokeWidth="0.6"
              strokeLinejoin="round"
              initial={false}
              animate={teethMotion}
              transition={teethTransition}
            />
            <path
              d="M16.6 20.2 Q20 16.6 25 16.2"
              stroke="#ffffff"
              strokeOpacity="0.34"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </motion.g>

          {/* Lower jaw */}
          <motion.g
            initial={false}
            animate={
              gulping
                ? animate
                  ? { rotate: [25, -3, 0] }
                  : { rotate: 0 }
                : hovering
                  ? { rotate: 30 }
                  : { rotate: 0 }
            }
            transition={upperJawTransition}
            style={{ transformOrigin: '11.5px 27px', transformBox: 'view-box' }}
          >
            <path
              d="M36.5 27 A12.5 12.5 0 0 1 11.5 27 Z"
              fill="var(--aether-accent)"
              fillOpacity="0.3"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <motion.path
              d="M15.2 27 H17.8 L16.5 23.7 Z M20.8 27 H23.4 L22.1 23.7 Z M26.4 27 H29 L27.7 23.7 Z M32 27 H34.6 L33.3 23.7 Z"
              fill="#ffffff"
              fillOpacity="0.94"
              stroke="#ffffff"
              strokeOpacity="0.85"
              strokeWidth="0.6"
              strokeLinejoin="round"
              initial={false}
              animate={teethMotion}
              transition={teethTransition}
            />
          </motion.g>

          {/* Success: crisp green check inside the closed orb. */}
          {done ? (
            <motion.path
              d="M18.6 27.3 L22.3 31 L29.8 22.6"
              stroke={SUCCESS}
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              initial={animate ? { pathLength: 0, opacity: 0 } : false}
              animate={{ pathLength: 1, opacity: 1 }}
              transition={animate ? { duration: s(0.28), ease: 'easeOut' } : { duration: 0 }}
            />
          ) : null}
        </motion.g>

        {/* Success: tiny radial sparkle ticks around the orb. */}
        {done ? (
          <motion.g
            initial={animate ? { opacity: 0, scale: 0.65, rotate: -14 } : false}
            animate={
              animate
                ? { opacity: [0, 1, 0.9], scale: [0.65, 1.08, 1], rotate: [-14, 0, 0] }
                : { opacity: 1 }
            }
            transition={
              animate
                ? { duration: s(0.55), times: [0, 0.55, 1], ease: 'easeOut' }
                : { duration: 0 }
            }
            style={{ transformOrigin: '24px 27px', transformBox: 'view-box' }}
          >
            {SPARK_TICKS.map((tick, index) => (
              <line
                key={index}
                x1={tick.x1}
                y1={tick.y1}
                x2={tick.x2}
                y2={tick.y2}
                stroke={tick.accent ? 'var(--aether-accent)' : SUCCESS}
                strokeWidth="1.9"
                strokeLinecap="round"
              />
            ))}
          </motion.g>
        ) : null}
      </svg>
    </span>
  );
};
