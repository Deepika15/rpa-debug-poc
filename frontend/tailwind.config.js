/** @type {import('tailwindcss').Config} */
export default {
  content: [
    './index.html',
    './src/**/*.{js,ts,jsx,tsx}',
  ],
  theme: {
    extend: {
      boxShadow: {
        glow: '0 0 40px rgba(99,102,241,0.25)',
      },
      backgroundImage: {
        'mesh': 'radial-gradient(circle at 10% 20%, rgba(99,102,241,0.30), transparent 35%), radial-gradient(circle at 90% 0%, rgba(16,185,129,0.25), transparent 35%), radial-gradient(circle at 90% 90%, rgba(244,63,94,0.18), transparent 40%), radial-gradient(circle at 0% 100%, rgba(59,130,246,0.20), transparent 45%)',
      },
    },
  },
  plugins: [],
};
