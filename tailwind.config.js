/** @type {import('tailwindcss').Config} */
// The design guide's tokens (FR-86), by the guide's own names. The retired
// palette (gold #c8963e, muted #9a9a8e, the bright mint, Cormorant) is gone
// rather than renamed, so a stray old class fails to compile to anything.
export default {
  prefix: "hsc-",
  content: [
    "./entrypoints/**/*.{ts,tsx,html}",
    "./components/**/*.{ts,tsx}",
    "./lib/**/*.{ts,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        paper: "#f5f4f0",
        surface: "#ffffff",
        sunk: "#ece9e0",
        band: "#e7e3d8",
        ink: "#17201b",
        "ink-2": "#3d433e",
        "ink-3": "#5f645d",
        line: "#e2e0d8",
        "line-strong": "#8c897f",
        "forest-950": "#0f1f1a",
        "forest-800": "#1f4a3a",
        "forest-700": "#2c4a3e",
        // On forest-950 only.
        mint: "#b6e3c6",
        // The agent's asking price, and nothing else.
        asking: "#8a5a12",
        "asking-on-dark": "#e2b56b",
        "on-dark": "#f5f4f0",
      },
      fontFamily: {
        serif: ['"Newsreader"', "Georgia", "serif"],
        sans: ['"DM Sans"', "system-ui", "-apple-system", "sans-serif"],
      },
      boxShadow: {
        float: "0 6px 24px rgba(15,31,26,.16)",
      },
    },
  },
  plugins: [],
};
