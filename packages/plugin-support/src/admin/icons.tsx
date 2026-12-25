"use client";

import {
  Mail,
  Monitor,
  Phone,
  Server,
  Smartphone,
  Store,
  type LucideIcon,
  type LucideProps,
} from "lucide-react";

import type { SupportIcon } from "../options";
import type { Status } from "../records";
import type { ReactNode } from "react";

type IconProps = Readonly<{ size?: number; className?: string }>;

/** Lucide icons with the line of the screens. */
export const line = (size: number): LucideProps => ({
  size,
  strokeWidth: 1.7,
  "aria-hidden": true,
});

function Drawing({
  size = 16,
  className,
  children,
}: IconProps & Readonly<{ children: ReactNode }>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

/** Logos from Simple Icons (CC0). */
const logos = {
  apple:
    "M12.152 6.896c-.948 0-2.415-1.078-3.96-1.040-2.040.027-3.910 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.090 1.013 1.454 2.208 3.090 3.792 3.039 1.520-.065 2.090-.987 3.935-.987 1.831 0 2.350.987 3.960.948 1.637-.026 2.676-1.480 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.220-4.857-.026-3.040 2.480-4.494 2.597-4.559-1.429-2.090-3.623-2.324-4.390-2.376-2-.156-3.675 1.090-4.610 1.090zM15.530 3.830c.843-1.012 1.400-2.427 1.245-3.830-1.207.052-2.662.805-3.532 1.818-.780.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701",
  android:
    "M17.523 15.341c-.551 0-.999-.449-.999-1s.448-.999.999-.999.999.448.999.999-.448 1-.999 1m-11.046 0c-.551 0-.999-.449-.999-1s.448-.999.999-.999.999.448.999.999-.448 1-.999 1m11.405-6.020 1.997-3.459a.416.416 0 0 0-.152-.568.416.416 0 0 0-.568.152l-2.022 3.503C15.590 8.244 13.853 7.851 12 7.851s-3.590.393-5.137 1.099L4.841 5.447a.416.416 0 0 0-.568-.152.416.416 0 0 0-.152.568l1.997 3.459C2.689 11.187.343 14.659 0 18.761h24c-.344-4.102-2.689-7.574-6.118-9.440",
  whatsapp:
    "M17.472 14.382c-.297-.149-1.758-.867-2.030-.967-.273-.099-.471-.148-.670.150-.197.297-.767.966-.940 1.164-.173.199-.347.223-.644.075-.297-.150-1.255-.463-2.390-1.475-.883-.788-1.480-1.761-1.653-2.059-.173-.297-.018-.458.130-.606.134-.133.298-.347.446-.520.149-.174.198-.298.298-.497.099-.198.050-.371-.025-.520-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.500-.669-.510-.173-.008-.371-.010-.570-.010-.198 0-.520.074-.792.372-.272.297-1.040 1.016-1.040 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.200 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.360.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.570-.347m-5.421 7.403h-.004a9.870 9.870 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.860 9.860 0 0 1-1.510-5.260c.001-5.450 4.436-9.884 9.888-9.884 2.640 0 5.122 1.030 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.450-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.050 0C5.495 0 .160 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.890-5.335 11.893-11.893a11.821 11.821 0 0 0-3.480-8.413Z",
} as const;

const pictures: Readonly<Record<Exclude<SupportIcon, keyof typeof logos>, LucideIcon>> = {
  mail: Mail,
  monitor: Monitor,
  phone: Phone,
  server: Server,
  smartphone: Smartphone,
  store: Store,
};

const isLogo = (name: SupportIcon): name is keyof typeof logos => Object.hasOwn(logos, name);

/** The icon of an origin or of the value of a fact. */
export function PlaceIcon({ name, size = 14 }: Readonly<{ name: SupportIcon; size?: number }>) {
  if (isLogo(name)) {
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} fill="currentColor" aria-hidden="true">
        <path d={logos[name]} />
      </svg>
    );
  }
  const Picture = pictures[name];
  return <Picture {...line(size)} />;
}

const quarter = { cx: 12, cy: 12, r: 3.48, pathLength: 4, strokeWidth: 6.96 } as const;

/** A circle that fills as the case moves on. */
export function StatusIcon({ status, ...props }: IconProps & Readonly<{ status: Status }>) {
  if (status === "resolved") {
    return (
      <Drawing {...props}>
        <circle cx="12" cy="12" r="10.7" fill="currentColor" stroke="none" />
        <path
          d="m7.8 12.4 2.9 2.8 5.5-6"
          stroke="var(--qb-surface)"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Drawing>
    );
  }
  if (status === "new") {
    return (
      <Drawing {...props}>
        <circle cx="12" cy="12" r="9.7" strokeDasharray="3.8 2.295" pathLength="60.95" />
      </Drawing>
    );
  }
  return (
    <Drawing {...props}>
      <circle cx="12" cy="12" r="9.7" />
      <circle
        {...quarter}
        strokeDasharray={status === "waiting" ? "3 4" : "1.5 4"}
        transform="rotate(-90 12 12)"
      />
    </Drawing>
  );
}
