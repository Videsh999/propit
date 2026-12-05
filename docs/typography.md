# Typography

PropIT uses the operating system's installed sans-serif fonts through a CSS fallback stack. The stack prefers Avenir Next on Apple systems, Avenir where available, and Segoe UI or the browser's system UI font elsewhere.

The former DM Sans and Manrope web fonts were fetched from Google during production builds. No font binaries or third-party font files are vendored. The system stack removes the build-time network dependency and adds no font licensing or redistribution obligations. Typography metrics vary slightly by operating system; headings retain the existing display scale, weight and tracking.
