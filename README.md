# Aanya — Hinglish AI Partner & WhatsApp Companion

🚀 **Live Deployment**: [https://aanya-614a.onrender.com](https://aanya-614a.onrender.com)  
📂 **GitHub Repository**: [https://github.com/Akash-codek/Ananya](https://github.com/Akash-codek/Ananya)

---

## 🌟 Overview
A full-stack, immersive WhatsApp-style AI partner web application built with **React**, **Vite**, **Tailwind CSS**, and **Express**, powered by the **Google Gemini SDK** (`@google/genai`).

---

## ✨ Key Features

1. **WhatsApp-Style Chat Interface**:
   - Real-time chat with Aanya in natural Roman Hinglish.
   - Message status ticks (sent, delivered, read), chat bubbles, timestamps, and emoji reactions.
   - Media attachments, reply quoting, and voice note playback.

2. **Adaptive Moods & Chupke (Secret) Mode**:
   - Switch between **Pyaari** (warm & caring), **Filmy** (Bollywood romance), **Nakhre** (pouty teasing), and **2 AM** (deep talks) moods.
   - **Chupke Mode**: Toggle ON when around parents or friends to receive ultra-short hushed replies (`"hmm"`, `"accha"`) and creative excuses (`"Mumma paas hi hai"`).

3. **View-Once Private Photos & Custom Photo Vault**:
   - Upload personal selfies and private photos with custom trigger keywords.
   - When matching keywords appear in chat, Aanya automatically replies with the right photo and contextual caption.
   - Private photos arrive as **View-Once** cards that lock after viewing.

4. **Interactive Couple Games & Scoreboard**:
   - Play 7 couple games directly inside chat: **Heart vs Kiss (Tic-Tac-Toe)**, **This or That**, **Truth or Dare**, **Know Me Quiz**, **20 Questions**, **Rapid-Fire**, and **Complete the Shayari**.
   - Live couple scoreboard tracking wins, bond points, and streaks.

5. **Live Voice Calls & Whisper Mode**:
   - Real-time voice call simulation with speech recognition, customizable pause gaps, and voice modulation.

6. **Automated Portfolio Video Generator**:
   - Includes an automated script (`generate-portfolio-video.mjs`) using Playwright, Gemini TTS, and FFmpeg to produce narrated walkthrough videos.

---

## 🛠️ Tools & Technologies Used

### Frontend Architecture
- **React 19 & TypeScript**: Component-based UI with strong typing.
- **Tailwind CSS v4**: Modern utility-first styling with responsive dark mode and custom scrollbars.
- **Vite 8**: Lightning-fast frontend tooling and bundle optimization.
- **Lucide React**: Clean, modern UI icons for chat controls, media, and navigation.

### Backend & AI Integration
- **Node.js & Express (`server.ts`)**: Full-stack server handling API routes, chat logic, fallback matching, and static serving.
- **Google GenAI SDK (`@google/genai`)**: Interfacing with Gemini models for adaptive Hinglish chat generation, audio TTS, and live interactions.
- **WebSocket (`ws`)**: Real-time communication support for live voice calls and audio streaming.

### Automation & Deployment
- **Playwright**: Headless browser automation for automated screenshot generation and portfolio recording.
- **FFmpeg**: Video encoding, slide compositing, audio mixing, and portfolio video generation.
- **Render**: Cloud hosting and continuous deployment from GitHub (`main` branch).
- **`localStorage`**: Client-side persistence for chat history, custom uploaded photos, couple scores, and user preferences.

---

## 🚀 Getting Started Locally

1. **Clone the repository**:
   ```bash
   git clone https://github.com/Akash-codek/Ananya.git
   cd Ananya
   ```

2. **Install dependencies**:
   ```bash
   npm install
   ```

3. **Configure environment variables**:
   Create a `.env` file in the root directory:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   PORT=3000
   ```

4. **Run development server**:
   ```bash
   npm run dev
   ```

5. **Build for production**:
   ```bash
   npm run build
   ```
