/**
 * Renderer Bridge
 * Sets up the window.cheatingDaddy global that the main process expects.
 * This bridges the React app with Electron's IPC and main process shortcuts.
 */

// Check if running in Electron
const isElectron = typeof window !== 'undefined' && window.process && window.process.type === 'renderer';

// Get ipcRenderer only if in Electron environment
const ipcRenderer = isElectron ? window.require('electron').ipcRenderer : null;

// Platform detection with fallback for browser
const isLinux = isElectron ? process.platform === 'linux' : false;
const isMacOS = isElectron ? process.platform === 'darwin' : false;

let mediaStream = null;
let screenshotInterval = null;
let audioContext = null;
let audioProcessor = null;
let micAudioProcessor = null;
// eslint-disable-next-line no-unused-vars
let audioBuffer = [];
const SAMPLE_RATE = 24000;
// eslint-disable-next-line no-unused-vars
const AUDIO_CHUNK_DURATION = 0.1; // seconds
const BUFFER_SIZE = 4096;

let hiddenVideo = null;
let offscreenCanvas = null;
let offscreenContext = null;
let currentImageQuality = 'medium';

// Reference to the React app's methods - will be set by CheatingDaddyApp
let appRef = {
    getCurrentView: () => 'main',
    handleStart: () => {},
    setStatus: () => {},
    addNewResponse: () => {},
    updateCurrentResponse: () => {},
    getLayoutMode: () => 'normal',
};

// Function to register React app methods
export function registerAppRef(ref) {
    appRef = { ...appRef, ...ref };
}

// ============ STORAGE API ============
// Mock storage for browser development
const mockStorage = {
    config: { onboarded: true },
    preferences: {},
    credentials: {},
    keybinds: null,
};

const storage = {
    async getConfig() {
        if (!ipcRenderer) return mockStorage.config;
        const result = await ipcRenderer.invoke('storage:get-config');
        return result.success ? result.data : {};
    },
    async setConfig(config) {
        if (!ipcRenderer) {
            mockStorage.config = config;
            return { success: true };
        }
        return ipcRenderer.invoke('storage:set-config', config);
    },
    async updateConfig(key, value) {
        if (!ipcRenderer) {
            mockStorage.config[key] = value;
            return { success: true };
        }
        return ipcRenderer.invoke('storage:update-config', key, value);
    },
    async getCredentials() {
        if (!ipcRenderer) return mockStorage.credentials;
        const result = await ipcRenderer.invoke('storage:get-credentials');
        return result.success ? result.data : {};
    },
    async setCredentials(credentials) {
        if (!ipcRenderer) {
            mockStorage.credentials = credentials;
            return { success: true };
        }
        return ipcRenderer.invoke('storage:set-credentials', credentials);
    },
    async getApiKey() {
        if (!ipcRenderer) return '';
        const result = await ipcRenderer.invoke('storage:get-api-key');
        return result.success ? result.data : '';
    },
    async setApiKey(apiKey) {
        if (!ipcRenderer) return { success: true };
        return ipcRenderer.invoke('storage:set-api-key', apiKey);
    },
    async getPreferences() {
        if (!ipcRenderer) return mockStorage.preferences;
        const result = await ipcRenderer.invoke('storage:get-preferences');
        return result.success ? result.data : {};
    },
    async setPreferences(preferences) {
        if (!ipcRenderer) {
            mockStorage.preferences = preferences;
            return { success: true };
        }
        return ipcRenderer.invoke('storage:set-preferences', preferences);
    },
    async updatePreference(key, value) {
        if (!ipcRenderer) {
            mockStorage.preferences[key] = value;
            return { success: true };
        }
        return ipcRenderer.invoke('storage:update-preference', key, value);
    },
    async getKeybinds() {
        if (!ipcRenderer) return mockStorage.keybinds;
        const result = await ipcRenderer.invoke('storage:get-keybinds');
        return result.success ? result.data : null;
    },
    async setKeybinds(keybinds) {
        if (!ipcRenderer) {
            mockStorage.keybinds = keybinds;
            return { success: true };
        }
        return ipcRenderer.invoke('storage:set-keybinds', keybinds);
    },
    async getAllSessions() {
        if (!ipcRenderer) return [];
        const result = await ipcRenderer.invoke('storage:get-all-sessions');
        return result.success ? result.data : [];
    },
    async getSession(sessionId) {
        if (!ipcRenderer) return null;
        const result = await ipcRenderer.invoke('storage:get-session', sessionId);
        return result.success ? result.data : null;
    },
    async saveSession(sessionId, data) {
        if (!ipcRenderer) return { success: true };
        return ipcRenderer.invoke('storage:save-session', sessionId, data);
    },
    async deleteSession(sessionId) {
        if (!ipcRenderer) return { success: true };
        return ipcRenderer.invoke('storage:delete-session', sessionId);
    },
    async deleteAllSessions() {
        if (!ipcRenderer) return { success: true };
        return ipcRenderer.invoke('storage:delete-all-sessions');
    },
    async clearAll() {
        if (!ipcRenderer) return { success: true };
        return ipcRenderer.invoke('storage:clear-all');
    },
    async getTodayLimits() {
        if (!ipcRenderer) return {};
        const result = await ipcRenderer.invoke('storage:get-today-limits');
        return result.success ? result.data : {};
    },
    async incrementLimit(type) {
        if (!ipcRenderer) return { success: true };
        return ipcRenderer.invoke('storage:increment-limit', type);
    },
    async resetLimits() {
        if (!ipcRenderer) return { success: true };
        return ipcRenderer.invoke('storage:reset-limits');
    },
};

// ============ PREFERENCES CACHE ============
let preferencesCache = null;

async function loadPreferencesCache() {
    preferencesCache = await storage.getPreferences();
    currentImageQuality = preferencesCache?.selectedImageQuality || 'medium';
    return preferencesCache;
}

// ============ GEMINI INITIALIZATION ============
/**
 * UI intentionally hides API errors and cooldowns for minimal user distraction.
 */
async function initializeGemini(selectedProfile = 'interview', selectedLanguage = 'en-US') {
    if (!ipcRenderer) {
        console.warn('initializeGemini: Not running in Electron');
        return false;
    }
    const apiKey = await storage.getApiKey();
    if (apiKey) {
        const prefs = await storage.getPreferences();
        const success = await ipcRenderer.invoke('initialize-gemini', apiKey, prefs.customPrompt || '', selectedProfile, selectedLanguage);
        if (success) {
            appRef.setStatus('Working');
        } else {
            // Hide errors from user - just show Idle
            console.log('[Internal] Gemini init failed - UI stays calm');
            appRef.setStatus('Idle');
        }
        return success;
    }
    return false;
}

// ============ AUDIO CAPTURE (NATIVE MACOS) ============
async function startMacOSAudioCapture() {
    if (!ipcRenderer) {
        console.warn('startMacOSAudioCapture: Not running in Electron');
        return false;
    }
    console.log('Starting native macOS audio capture...');
    try {
        const audioResult = await ipcRenderer.invoke('start-macos-audio');
        if (audioResult && audioResult.success) {
            console.log('Native macOS audio capture started');
            return true;
        } else {
            console.error('Failed to start native audio capture:', audioResult?.error);
            return false;
        }
    } catch (error) {
        console.error('Error starting macOS audio capture:', error);
        return false;
    }
}

async function startMicrophoneCapture() {
    try {
        console.log('Starting microphone capture...');
        const micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                channelCount: 1,
                sampleRate: SAMPLE_RATE,
                echoCancellation: true,
                noiseSuppression: true,
            },
        });

        if (!audioContext) {
            audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
        }

        const micSource = audioContext.createMediaStreamSource(micStream);
        micAudioProcessor = audioContext.createScriptProcessor(BUFFER_SIZE, 1, 1);

        micAudioProcessor.onaudioprocess = audioEvent => {
            if (!ipcRenderer) return; // Skip if not in Electron
            const inputData = audioEvent.inputBuffer.getChannelData(0);
            const pcm16 = new Int16Array(inputData.length);
            for (let i = 0; i < inputData.length; i++) {
                const s = Math.max(-1, Math.min(1, inputData[i]));
                pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
            }
            const uint8Array = new Uint8Array(pcm16.buffer);
            const base64Audio = btoa(String.fromCharCode(...uint8Array));
            ipcRenderer.invoke('send-mic-audio-content', {
                data: base64Audio,
                mimeType: 'audio/pcm;rate=24000',
            });
        };

        micSource.connect(micAudioProcessor);
        micAudioProcessor.connect(audioContext.destination);
        console.log('Microphone capture started');
        return true;
    } catch (error) {
        console.error('Failed to start microphone capture:', error);
        return false;
    }
}

// ============ CAPTURE FUNCTIONS ============
async function startCapture(interval, quality) {
    currentImageQuality = quality;
    const prefs = await storage.getPreferences();
    const captureMode = prefs?.captureMode || 'both';

    // Get display media for screen capture
    try {
        mediaStream = await navigator.mediaDevices.getDisplayMedia({
            video: { cursor: 'never' },
            audio: !isLinux,
            preferCurrentTab: false,
            selfBrowserSurface: 'exclude',
            systemAudio: 'include',
        });
    } catch (error) {
        console.error('Failed to get display media:', error);
        return;
    }

    setupScreenshotCapture(interval);

    // Start audio based on mode
    if (captureMode === 'mic' || captureMode === 'both') {
        await startMicrophoneCapture();
    }

    if (captureMode === 'system' || captureMode === 'both') {
        if (isMacOS) {
            await startMacOSAudioCapture();
        } else if (!isLinux) {
            const audioTrack = mediaStream.getAudioTracks()[0];
            if (audioTrack) {
                setupSystemAudioCapture(audioTrack);
            }
        }
    }
}

function setupScreenshotCapture(interval) {
    if (!mediaStream) return;

    hiddenVideo = document.createElement('video');
    hiddenVideo.srcObject = mediaStream;
    hiddenVideo.autoplay = true;
    hiddenVideo.muted = true;
    hiddenVideo.playsInline = true;

    hiddenVideo.onloadedmetadata = () => {
        hiddenVideo.play().catch(e => console.error('Video play error:', e));

        offscreenCanvas = document.createElement('canvas');
        offscreenContext = offscreenCanvas.getContext('2d');

        const intervalSeconds = parseInt(interval);
        if (intervalSeconds > 0) {
            screenshotInterval = setInterval(() => {
                captureScreenshot();
            }, intervalSeconds * 1000);
        }
    };
}

function setupSystemAudioCapture(audioTrack) {
    if (!audioContext) {
        audioContext = new AudioContext({ sampleRate: SAMPLE_RATE });
    }

    const audioStream = new MediaStream([audioTrack]);
    const source = audioContext.createMediaStreamSource(audioStream);
    audioProcessor = audioContext.createScriptProcessor(BUFFER_SIZE, 1, 1);

    audioProcessor.onaudioprocess = audioEvent => {
        if (!ipcRenderer) return; // Skip if not in Electron
        const inputData = audioEvent.inputBuffer.getChannelData(0);
        const pcm16 = new Int16Array(inputData.length);
        for (let i = 0; i < inputData.length; i++) {
            const s = Math.max(-1, Math.min(1, inputData[i]));
            pcm16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        const uint8Array = new Uint8Array(pcm16.buffer);
        const base64Audio = btoa(String.fromCharCode(...uint8Array));
        ipcRenderer.invoke('send-audio-content', {
            data: base64Audio,
            mimeType: 'audio/pcm;rate=24000',
        });
    };

    source.connect(audioProcessor);
    audioProcessor.connect(audioContext.destination);
}

function getImageDimensions(quality) {
    const dimensions = {
        low: { width: 640, height: 480, jpegQuality: 0.5 },
        medium: { width: 1280, height: 720, jpegQuality: 0.7 },
        high: { width: 1920, height: 1080, jpegQuality: 0.85 },
    };
    return dimensions[quality] || dimensions.medium;
}

function captureScreenshot() {
    if (!hiddenVideo || !offscreenContext) return;

    const { width, height, jpegQuality } = getImageDimensions(currentImageQuality);
    offscreenCanvas.width = width;
    offscreenCanvas.height = height;

    offscreenContext.drawImage(hiddenVideo, 0, 0, width, height);

    // Use toBlob + FileReader like the original implementation
    offscreenCanvas.toBlob(
        async blob => {
            if (!blob) {
                console.error('Failed to create blob from canvas');
                return;
            }

            const reader = new FileReader();
            reader.onloadend = async () => {
                if (!ipcRenderer) return; // Skip if not in Electron
                const base64data = reader.result.split(',')[1];

                // Validate base64 data
                if (!base64data || base64data.length < 100) {
                    console.error('Invalid base64 data generated');
                    return;
                }

                // Default prompt for automatic screenshots
                const DEFAULT_SCREENSHOT_PROMPT = 'Analyze this screen capture and provide relevant assistance based on what you see.';

                const result = await ipcRenderer.invoke('send-image-content', {
                    data: base64data,
                    prompt: DEFAULT_SCREENSHOT_PROMPT,
                });

                if (result.success) {
                    console.log(`Image sent successfully (${offscreenCanvas.width}x${offscreenCanvas.height})`);
                } else {
                    console.error('Failed to send image:', result.error);
                }
            };
            reader.readAsDataURL(blob);
        },
        'image/jpeg',
        jpegQuality
    );
}

const MANUAL_SCREENSHOT_PROMPT = `Help me on this page, give me the answer no bs, complete answer.
So if its a code question, give me the approach in few bullet points, then the entire code. Also if theres anything else i need to know, tell me.
If its a question about the website, give me the answer no bs, complete answer.
If its a mcq question, give me the answer no bs, complete answer.`;

function captureManualScreenshot() {
    if (!hiddenVideo || !offscreenContext) {
        console.warn('Cannot capture screenshot: video not ready');
        return;
    }

    const { width, height, jpegQuality } = getImageDimensions(currentImageQuality);
    offscreenCanvas.width = width;
    offscreenCanvas.height = height;

    offscreenContext.drawImage(hiddenVideo, 0, 0, width, height);

    // Use toBlob + FileReader like the original implementation
    offscreenCanvas.toBlob(
        async blob => {
            if (!blob) {
                console.error('Failed to create blob from canvas');
                return;
            }

            const reader = new FileReader();
            reader.onloadend = async () => {
                if (!ipcRenderer) return; // Skip if not in Electron
                const base64data = reader.result.split(',')[1];

                if (!base64data || base64data.length < 100) {
                    console.error('Invalid base64 data generated');
                    return;
                }

                // Send image with prompt to HTTP API (response streams via IPC events)
                const result = await ipcRenderer.invoke('send-image-content', {
                    data: base64data,
                    prompt: MANUAL_SCREENSHOT_PROMPT,
                });

                if (result.success) {
                    console.log(`Image response completed from ${result.model}`);
                } else {
                    console.error('Failed to get image response:', result.error);
                    appRef.addNewResponse(`Error: ${result.error}`);
                }
            };
            reader.readAsDataURL(blob);
        },
        'image/jpeg',
        jpegQuality
    );
}

function stopCapture() {
    if (screenshotInterval) {
        clearInterval(screenshotInterval);
        screenshotInterval = null;
    }

    if (mediaStream) {
        mediaStream.getTracks().forEach(track => track.stop());
        mediaStream = null;
    }

    if (audioProcessor) {
        audioProcessor.disconnect();
        audioProcessor = null;
    }

    if (micAudioProcessor) {
        micAudioProcessor.disconnect();
        micAudioProcessor = null;
    }

    if (audioContext) {
        audioContext.close();
        audioContext = null;
    }

    if (isMacOS && ipcRenderer) {
        ipcRenderer.invoke('stop-macos-audio').catch(err => {
            console.error('Error stopping macOS audio:', err);
        });
    }

    hiddenVideo = null;
    offscreenCanvas = null;
    offscreenContext = null;
    audioBuffer = [];
}

async function sendTextMessage(text) {
    if (!ipcRenderer) {
        console.warn('sendTextMessage: Not running in Electron');
        return { success: false, error: 'Not running in Electron' };
    }

    if (!text || text.trim().length === 0) {
        console.warn('Cannot send empty text message');
        return { success: false, error: 'Empty message' };
    }

    try {
        const result = await ipcRenderer.invoke('send-text-message', text);
        if (result.success) {
            console.log('Text message sent successfully');
        } else {
            console.error('Failed to send text message:', result.error);
        }
        return result;
    } catch (error) {
        console.error('Error sending text message:', error);
        return { success: false, error: error.message };
    }
}

// ============ SHORTCUT HANDLER ============
function handleShortcut(shortcutKey) {
    const currentView = appRef.getCurrentView();

    if (shortcutKey === 'ctrl+enter' || shortcutKey === 'cmd+enter') {
        if (currentView === 'main') {
            appRef.handleStart();
        } else {
            captureManualScreenshot();
        }
    }
}

// ============ THEME SYSTEM ============
const theme = {
    themes: {
        dark: {
            background: '#1e1e1e',
            text: '#e0e0e0',
            textSecondary: '#a0a0a0',
            textMuted: '#6b6b6b',
            border: '#333333',
            accent: '#ffffff',
            btnPrimaryBg: '#ffffff',
            btnPrimaryText: '#000000',
            btnPrimaryHover: '#e0e0e0',
            tooltipBg: '#1a1a1a',
            tooltipText: '#ffffff',
            keyBg: 'rgba(255,255,255,0.1)',
        },
        light: {
            background: '#ffffff',
            text: '#1a1a1a',
            textSecondary: '#555555',
            textMuted: '#888888',
            border: '#e0e0e0',
            accent: '#000000',
            btnPrimaryBg: '#1a1a1a',
            btnPrimaryText: '#ffffff',
            btnPrimaryHover: '#333333',
            tooltipBg: '#1a1a1a',
            tooltipText: '#ffffff',
            keyBg: 'rgba(0,0,0,0.1)',
        },
        midnight: {
            background: '#0d1117',
            text: '#c9d1d9',
            textSecondary: '#8b949e',
            textMuted: '#6e7681',
            border: '#30363d',
            accent: '#58a6ff',
            btnPrimaryBg: '#58a6ff',
            btnPrimaryText: '#0d1117',
            btnPrimaryHover: '#79b8ff',
            tooltipBg: '#161b22',
            tooltipText: '#c9d1d9',
            keyBg: 'rgba(88,166,255,0.15)',
        },
        sepia: {
            background: '#f4ecd8',
            text: '#5c4b37',
            textSecondary: '#7a6a56',
            textMuted: '#998875',
            border: '#d4c8b0',
            accent: '#8b4513',
            btnPrimaryBg: '#5c4b37',
            btnPrimaryText: '#f4ecd8',
            btnPrimaryHover: '#7a6a56',
            tooltipBg: '#5c4b37',
            tooltipText: '#f4ecd8',
            keyBg: 'rgba(92,75,55,0.15)',
        },
        nord: {
            background: '#2e3440',
            text: '#eceff4',
            textSecondary: '#d8dee9',
            textMuted: '#4c566a',
            border: '#3b4252',
            accent: '#88c0d0',
            btnPrimaryBg: '#88c0d0',
            btnPrimaryText: '#2e3440',
            btnPrimaryHover: '#8fbcbb',
            tooltipBg: '#3b4252',
            tooltipText: '#eceff4',
            keyBg: 'rgba(136,192,208,0.15)',
        },
        dracula: {
            background: '#282a36',
            text: '#f8f8f2',
            textSecondary: '#bd93f9',
            textMuted: '#6272a4',
            border: '#44475a',
            accent: '#ff79c6',
            btnPrimaryBg: '#ff79c6',
            btnPrimaryText: '#282a36',
            btnPrimaryHover: '#ff92d0',
            tooltipBg: '#44475a',
            tooltipText: '#f8f8f2',
            keyBg: 'rgba(255,121,198,0.15)',
        },
        monokai: {
            background: '#272822',
            text: '#f8f8f2',
            textSecondary: '#a6e22e',
            textMuted: '#75715e',
            border: '#3e3d32',
            accent: '#f92672',
            btnPrimaryBg: '#a6e22e',
            btnPrimaryText: '#272822',
            btnPrimaryHover: '#bef24d',
            tooltipBg: '#3e3d32',
            tooltipText: '#f8f8f2',
            keyBg: 'rgba(166,226,46,0.15)',
        },
        ocean: {
            background: '#1b2838',
            text: '#c7d5e0',
            textSecondary: '#66c0f4',
            textMuted: '#4a6278',
            border: '#2a475e',
            accent: '#66c0f4',
            btnPrimaryBg: '#66c0f4',
            btnPrimaryText: '#1b2838',
            btnPrimaryHover: '#8ed0f8',
            tooltipBg: '#2a475e',
            tooltipText: '#c7d5e0',
            keyBg: 'rgba(102,192,244,0.15)',
        },
        forest: {
            background: '#1e2a1e',
            text: '#c8d6c8',
            textSecondary: '#7cb342',
            textMuted: '#4a5a4a',
            border: '#2d3d2d',
            accent: '#7cb342',
            btnPrimaryBg: '#7cb342',
            btnPrimaryText: '#1e2a1e',
            btnPrimaryHover: '#9ccc65',
            tooltipBg: '#2d3d2d',
            tooltipText: '#c8d6c8',
            keyBg: 'rgba(124,179,66,0.15)',
        },
        rose: {
            background: '#2d1f2d',
            text: '#e8d5e8',
            textSecondary: '#e91e63',
            textMuted: '#5a4a5a',
            border: '#3d2d3d',
            accent: '#e91e63',
            btnPrimaryBg: '#e91e63',
            btnPrimaryText: '#2d1f2d',
            btnPrimaryHover: '#f06292',
            tooltipBg: '#3d2d3d',
            tooltipText: '#e8d5e8',
            keyBg: 'rgba(233,30,99,0.15)',
        },
    },
    currentTheme: 'dark',
    async load() {
        const prefs = await storage.getPreferences();
        const themeName = prefs?.theme || 'dark';
        this.apply(themeName);
    },
    apply(themeName) {
        const t = this.themes[themeName] || this.themes.dark;
        this.currentTheme = themeName;
        const root = document.documentElement;

        root.style.setProperty('--text-color', t.text);
        root.style.setProperty('--text-secondary', t.textSecondary);
        root.style.setProperty('--text-muted', t.textMuted);
        root.style.setProperty('--description-color', t.textSecondary);
        root.style.setProperty('--placeholder-color', t.textMuted);
        root.style.setProperty('--border-color', t.border);
        root.style.setProperty('--border-subtle', t.border);
        root.style.setProperty('--border-default', t.border);
        root.style.setProperty('--header-actions-color', t.textSecondary);
        root.style.setProperty('--icon-button-color', t.textSecondary);
        root.style.setProperty('--button-border', t.border);
        root.style.setProperty('--start-button-background', t.btnPrimaryBg);
        root.style.setProperty('--start-button-color', t.btnPrimaryText);
        root.style.setProperty('--start-button-border', t.btnPrimaryBg);
        root.style.setProperty('--start-button-hover-background', t.btnPrimaryHover);
        root.style.setProperty('--start-button-hover-border', t.btnPrimaryHover);
        root.style.setProperty('--text-input-button-background', t.btnPrimaryBg);
        root.style.setProperty('--text-input-button-hover', t.btnPrimaryHover);
        root.style.setProperty('--link-color', t.text);
        root.style.setProperty('--key-background', t.keyBg);
        root.style.setProperty('--scrollbar-thumb', t.border);
        root.style.setProperty('--scrollbar-thumb-hover', t.textMuted);
    },
    getThemeNames() {
        return Object.keys(this.themes);
    },
    getCurrentTheme() {
        return this.currentTheme;
    },
};

// ============ IPC EVENT LISTENERS ============
if (ipcRenderer) {
    ipcRenderer.on('clear-sensitive-data', async () => {
        console.log('Clearing all data...');
        await storage.clearAll();
    });

    // Note: rate-limit-warning event removed - backend now skips cycles silently
}

// ============ GLOBAL CHEATING DADDY OBJECT ============
const cheatingDaddy = {
    getVersion: async () => (ipcRenderer ? ipcRenderer.invoke('get-app-version') : '0.0.0-dev'),

    // React app interface - these connect to React component methods
    element: () => ({ handleStart: appRef.handleStart }),
    e: () => ({ handleStart: appRef.handleStart }),
    getCurrentView: () => appRef.getCurrentView(),
    getLayoutMode: () => appRef.getLayoutMode(),

    setStatus: text => appRef.setStatus(text),
    addNewResponse: response => appRef.addNewResponse(response),
    updateCurrentResponse: response => appRef.updateCurrentResponse(response),

    // Core functionality
    initializeGemini,
    startCapture,
    stopCapture,
    sendTextMessage,
    handleShortcut,

    // Storage API
    storage,

    // Theme API
    theme,

    // Refresh preferences cache
    refreshPreferencesCache: loadPreferencesCache,

    // Platform detection
    isLinux,
    isMacOS,
};

// Make it globally available
window.cheatingDaddy = cheatingDaddy;

// Load theme after DOM is ready
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => theme.load());
} else {
    theme.load();
}

export default cheatingDaddy;
