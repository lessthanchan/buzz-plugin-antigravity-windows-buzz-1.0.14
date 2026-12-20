// The Antigravity mark for the agent type: Buzz shows a type's icon in the New agent
// dialog's Harness menu and on library cards, and falls back to a robot for a
// type without one. Built with buzz-app's own `defineIcon`, as its harness
// marks are (src/shared/design-system/icons), so it takes the same size and
// decorative defaults.
import { forwardRef } from "react";
import {
  defineIcon,
  type IconProps,
} from "@buzz/shared/design-system/icons/createDecorativeIcon";

/** The square drawing area, in its own units. */
const TILE_SIZE = 512;
const VIEW_BOX = `0 0 ${TILE_SIZE} ${TILE_SIZE}`;
/** 15% of the tile, as on the tiled harness marks in Buzz (HarnessLogos.tsx). */
const TILE_RADIUS = 77;
/** The mark's tile and glyph: a dark tile, with a white A. */
const TILE = "#111827";
const GLYPH = "#ffffff";

/** A simple A mark on a dark tile; drawn for this plugin, so no
 * brand asset is copied. Only the tile corners are rounded, so the mark sits
 * in Buzz's rounded type menus as its own marks do. */
const AntigravityLogoArtwork = forwardRef<SVGSVGElement, IconProps>(
  function AntigravityLogoArtwork({ size = "1em", ...props }, ref) {
    return (
      // biome-ignore lint/a11y/noSvgWithoutTitle: Buzz supplies accessibility semantics, as for its own marks.
      <svg
        ref={ref}
        width={size}
        height={size}
        viewBox={VIEW_BOX}
        xmlns="http://www.w3.org/2000/svg"
        {...props}
      >
        <rect
          width={TILE_SIZE}
          height={TILE_SIZE}
          rx={TILE_RADIUS}
          fill={TILE}
        />
        <path
          fillRule="evenodd"
          d="M256 88L432 424H352L320 360H192L160 424H80L256 88ZM222 296H290L256 222L222 296Z"
          fill={GLYPH}
        />
      </svg>
    );
  },
);

export const AntigravityIcon = defineIcon("custom", AntigravityLogoArtwork, {
  meaning: "Antigravity harness",
  category: "Custom brand mark",
  provenance: "Drawn for this plugin (no brand asset copied)",
  intendedSizes: [{ width: 32, height: 32 }],
});
