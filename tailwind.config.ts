import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{js,ts,jsx,tsx,mdx}"],
  theme: {
    extend: {
      colors: {
        telegram: {
          background: "#0e1621",
          panel: "#17212b",
          incoming: "#182533",
          outgoing: "#2b5278",
          muted: "#8b9ba9",
          blue: "#6ab2f2",
        },
      },
      boxShadow: {
        glow: "0 0 0 4px rgba(42, 171, 238, 0.1)",
      },
    },
  },
  plugins: [],
};

export default config;
