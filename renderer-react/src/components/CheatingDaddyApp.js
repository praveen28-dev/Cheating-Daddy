/**
 * CheatingDaddyApp - Main application component
 * Migrated from Lit.js to React - maintains exact same functionality and UI
 */
import React, { useState, useEffect, useCallback, useRef } from 'react';
import AppHeader from './AppHeader';
import MainView from './views/MainView';
import CustomizeView from './views/CustomizeView';
import HelpView from './views/HelpView';
import HistoryView from './views/HistoryView';
import AssistantView from './views/AssistantView';
import OnboardingView from './views/OnboardingView';
import { registerAppRef } from '../utils/rendererBridge';
import './CheatingDaddyApp.css';

function CheatingDaddyApp() {
    // State - mirrors Lit properties
    const [currentView, setCurrentView] = useState('main');
    const [statusText, setStatusText] = useState('');
    const [startTime, setStartTime] = useState(null);
    // eslint-disable-next-line no-unused-vars
    const [isRecording, setIsRecording] = useState(false);
    // eslint-disable-next-line no-unused-vars
    const [sessionActive, setSessionActive] = useState(false);
    const [selectedProfile, setSelectedProfile] = useState('interview');
    const [selectedLanguage, setSelectedLanguage] = useState('en-US');
    const [selectedScreenshotInterval, setSelectedScreenshotInterval] = useState('5');
    const [selectedImageQuality, setSelectedImageQuality] = useState('medium');
    const [layoutMode, setLayoutMode] = useState('normal');
    const [responses, setResponses] = useState([]);
    const [currentResponseIndex, setCurrentResponseIndex] = useState(-1);
    const [isClickThrough, setIsClickThrough] = useState(false);
    // eslint-disable-next-line no-unused-vars
    const [awaitingNewResponse, setAwaitingNewResponse] = useState(false);
    const [shouldAnimateResponse, setShouldAnimateResponse] = useState(false);
    // eslint-disable-next-line no-unused-vars
    const [storageLoaded, setStorageLoaded] = useState(false);

    const mainViewRef = useRef(null);
    const handleStartRef = useRef(null);

    // Helper functions for color manipulation
    const hexToRgb = hex => {
        const result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
        return result
            ? {
                  r: parseInt(result[1], 16),
                  g: parseInt(result[2], 16),
                  b: parseInt(result[3], 16),
              }
            : { r: 30, g: 30, b: 30 };
    };

    const lightenColor = (rgb, amount) => ({
        r: Math.min(255, rgb.r + amount),
        g: Math.min(255, rgb.g + amount),
        b: Math.min(255, rgb.b + amount),
    });

    const applyBackgroundAppearance = useCallback((backgroundColor, alpha) => {
        const root = document.documentElement;
        const baseRgb = hexToRgb(backgroundColor);
        const secondary = lightenColor(baseRgb, 7);
        const tertiary = lightenColor(baseRgb, 15);
        const hover = lightenColor(baseRgb, 20);

        root.style.setProperty('--header-background', `rgba(${baseRgb.r}, ${baseRgb.g}, ${baseRgb.b}, ${alpha})`);
        root.style.setProperty('--main-content-background', `rgba(${baseRgb.r}, ${baseRgb.g}, ${baseRgb.b}, ${alpha})`);
        root.style.setProperty('--bg-primary', `rgba(${baseRgb.r}, ${baseRgb.g}, ${baseRgb.b}, ${alpha})`);
        root.style.setProperty('--bg-secondary', `rgba(${secondary.r}, ${secondary.g}, ${secondary.b}, ${alpha})`);
        root.style.setProperty('--bg-tertiary', `rgba(${tertiary.r}, ${tertiary.g}, ${tertiary.b}, ${alpha})`);
        root.style.setProperty('--bg-hover', `rgba(${hover.r}, ${hover.g}, ${hover.b}, ${alpha})`);
        root.style.setProperty('--input-background', `rgba(${tertiary.r}, ${tertiary.g}, ${tertiary.b}, ${alpha})`);
        root.style.setProperty('--input-focus-background', `rgba(${tertiary.r}, ${tertiary.g}, ${tertiary.b}, ${alpha})`);
        root.style.setProperty('--hover-background', `rgba(${hover.r}, ${hover.g}, ${hover.b}, ${alpha})`);
        root.style.setProperty('--scrollbar-background', `rgba(${baseRgb.r}, ${baseRgb.g}, ${baseRgb.b}, ${alpha})`);
    }, []);

    const updateLayoutMode = useCallback(() => {
        if (layoutMode === 'compact') {
            document.documentElement.classList.add('compact-layout');
        } else {
            document.documentElement.classList.remove('compact-layout');
        }
    }, [layoutMode]);

    // Load from storage on mount
    useEffect(() => {
        const loadFromStorage = async () => {
            try {
                const [config, prefs] = await Promise.all([window.cheatingDaddy.storage.getConfig(), window.cheatingDaddy.storage.getPreferences()]);

                setCurrentView(config.onboarded ? 'main' : 'onboarding');
                applyBackgroundAppearance(prefs.backgroundColor ?? '#1e1e1e', prefs.backgroundTransparency ?? 0.8);
                setSelectedProfile(prefs.selectedProfile || 'interview');
                setSelectedLanguage(prefs.selectedLanguage || 'en-US');
                setSelectedScreenshotInterval(prefs.selectedScreenshotInterval || '5');
                setSelectedImageQuality(prefs.selectedImageQuality || 'medium');
                setLayoutMode(config.layout || 'normal');
                setStorageLoaded(true);
            } catch (error) {
                console.error('Error loading from storage:', error);
                setStorageLoaded(true);
            }
        };

        loadFromStorage();
    }, [applyBackgroundAppearance]);

    // Update layout mode when it changes
    useEffect(() => {
        updateLayoutMode();
    }, [layoutMode, updateLayoutMode]);

    // Set up IPC listeners
    useEffect(() => {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');

            const handleNewResponse = (_, response) => {
                setResponses(prev => [...prev, response]);
                setCurrentResponseIndex(prev => prev + 1);
                setAwaitingNewResponse(false);
            };

            const handleUpdateResponse = (_, response) => {
                setResponses(prev => {
                    if (prev.length > 0) {
                        return [...prev.slice(0, -1), response];
                    }
                    return [response];
                });
            };

            /**
             * UI intentionally hides API errors and cooldowns for minimal user distraction.
             * Filter status to only show Idle or Working.
             */
            const handleUpdateStatus = (_, status) => {
                if (!status) {
                    setStatusText('Idle');
                    return;
                }
                const lower = status.toLowerCase();
                // Show Working only for active states
                if (lower.includes('analyzing') || lower.includes('listening') || lower.includes('live') || lower.includes('working')) {
                    setStatusText('Working');
                } else {
                    // Hide all other statuses (errors, rate limits, etc.) - show Idle
                    setStatusText('Idle');
                }
            };

            const handleClickThroughToggled = (_, isEnabled) => {
                setIsClickThrough(isEnabled);
            };

            const handleReconnectFailed = (_, data) => {
                setResponses(prev => [...prev, data.message]);
            };

            ipcRenderer.on('new-response', handleNewResponse);
            ipcRenderer.on('update-response', handleUpdateResponse);
            ipcRenderer.on('update-status', handleUpdateStatus);
            ipcRenderer.on('click-through-toggled', handleClickThroughToggled);
            ipcRenderer.on('reconnect-failed', handleReconnectFailed);

            return () => {
                ipcRenderer.removeAllListeners('new-response');
                ipcRenderer.removeAllListeners('update-response');
                ipcRenderer.removeAllListeners('update-status');
                ipcRenderer.removeAllListeners('click-through-toggled');
                ipcRenderer.removeAllListeners('reconnect-failed');
            };
        }
    }, []);

    // Notify main process of view changes
    useEffect(() => {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            ipcRenderer.send('view-changed', currentView);
        }
    }, [currentView]);

    // Register app methods with the renderer bridge for main process shortcuts
    useEffect(() => {
        registerAppRef({
            getCurrentView: () => currentView,
            handleStart: () => handleStartRef.current?.(),
            setStatus: setStatusText,
            addNewResponse: response => {
                setResponses(prev => [...prev, response]);
                setCurrentResponseIndex(prev => prev + 1);
            },
            updateCurrentResponse: response => {
                setResponses(prev => {
                    if (prev.length > 0) {
                        return [...prev.slice(0, -1), response];
                    }
                    return [response];
                });
            },
            getLayoutMode: () => layoutMode,
        });
    }, [currentView, layoutMode]);

    // Event handlers
    const handleCustomizeClick = () => setCurrentView('customize');
    const handleHelpClick = () => setCurrentView('help');
    const handleHistoryClick = () => setCurrentView('history');

    const handleClose = async () => {
        if (['customize', 'help', 'history'].includes(currentView)) {
            setCurrentView('main');
        } else if (currentView === 'assistant') {
            window.cheatingDaddy.stopCapture();
            if (window.require) {
                const { ipcRenderer } = window.require('electron');
                await ipcRenderer.invoke('close-session');
            }
            setSessionActive(false);
            setCurrentView('main');
        } else {
            if (window.require) {
                const { ipcRenderer } = window.require('electron');
                await ipcRenderer.invoke('quit-application');
            }
        }
    };

    const handleHideToggle = async () => {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            await ipcRenderer.invoke('toggle-window-visibility');
        }
    };

    const handleStart = useCallback(async () => {
        const apiKey = await window.cheatingDaddy.storage.getApiKey();
        if (!apiKey || apiKey === '') {
            if (mainViewRef.current?.triggerApiKeyError) {
                mainViewRef.current.triggerApiKeyError();
            }
            return;
        }

        await window.cheatingDaddy.initializeGemini(selectedProfile, selectedLanguage);
        window.cheatingDaddy.startCapture(selectedScreenshotInterval, selectedImageQuality);
        setResponses([]);
        setCurrentResponseIndex(-1);
        setStartTime(Date.now());
        setCurrentView('assistant');
    }, [selectedProfile, selectedLanguage, selectedScreenshotInterval, selectedImageQuality]);

    // Keep handleStartRef updated with the latest handleStart
    useEffect(() => {
        handleStartRef.current = handleStart;
    }, [handleStart]);

    const handleAPIKeyHelp = async () => {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            await ipcRenderer.invoke('open-external', 'https://cheatingdaddy.com/help/api-key');
        }
    };

    const handleProfileChange = async profile => {
        setSelectedProfile(profile);
        await window.cheatingDaddy.storage.updatePreference('selectedProfile', profile);
    };

    const handleLanguageChange = async language => {
        setSelectedLanguage(language);
        await window.cheatingDaddy.storage.updatePreference('selectedLanguage', language);
    };

    const handleScreenshotIntervalChange = async interval => {
        setSelectedScreenshotInterval(interval);
        await window.cheatingDaddy.storage.updatePreference('selectedScreenshotInterval', interval);
    };

    const handleImageQualityChange = async quality => {
        setSelectedImageQuality(quality);
        await window.cheatingDaddy.storage.updatePreference('selectedImageQuality', quality);
    };

    const handleBackClick = () => setCurrentView('main');

    const handleExternalLinkClick = async url => {
        if (window.require) {
            const { ipcRenderer } = window.require('electron');
            await ipcRenderer.invoke('open-external', url);
        }
    };

    const handleSendText = async message => {
        const result = await window.cheatingDaddy.sendTextMessage(message);
        if (!result.success) {
            // UI intentionally hides API errors - log internally only
            console.log('[Internal] Message send failed:', result.error);
            // Stay calm - don't expose errors to user
            setStatusText('Idle');
        } else {
            setStatusText('Analyzing…');
            setAwaitingNewResponse(true);
        }
    };

    const handleResponseIndexChanged = index => {
        setCurrentResponseIndex(index);
        setShouldAnimateResponse(false);
    };

    const handleOnboardingComplete = () => setCurrentView('main');

    const handleLayoutModeChange = async newLayoutMode => {
        setLayoutMode(newLayoutMode);
        await window.cheatingDaddy.storage.updateConfig('layout', newLayoutMode);

        if (window.require) {
            try {
                const { ipcRenderer } = window.require('electron');
                await ipcRenderer.invoke('update-sizes');
            } catch (error) {
                console.error('Failed to update sizes in main process:', error);
            }
        }
    };

    const handleResponseAnimationComplete = () => {
        setShouldAnimateResponse(false);
    };

    // Render current view
    const renderCurrentView = () => {
        switch (currentView) {
            case 'onboarding':
                return <OnboardingView onComplete={handleOnboardingComplete} onClose={handleClose} />;
            case 'main':
                return (
                    <MainView ref={mainViewRef} onStart={handleStart} onAPIKeyHelp={handleAPIKeyHelp} onLayoutModeChange={handleLayoutModeChange} />
                );
            case 'customize':
                return (
                    <CustomizeView
                        selectedProfile={selectedProfile}
                        selectedLanguage={selectedLanguage}
                        selectedScreenshotInterval={selectedScreenshotInterval}
                        selectedImageQuality={selectedImageQuality}
                        layoutMode={layoutMode}
                        onProfileChange={handleProfileChange}
                        onLanguageChange={handleLanguageChange}
                        onScreenshotIntervalChange={handleScreenshotIntervalChange}
                        onImageQualityChange={handleImageQualityChange}
                        onLayoutModeChange={handleLayoutModeChange}
                    />
                );
            case 'help':
                return <HelpView onExternalLinkClick={handleExternalLinkClick} />;
            case 'history':
                return <HistoryView />;
            case 'assistant':
                return (
                    <AssistantView
                        responses={responses}
                        currentResponseIndex={currentResponseIndex}
                        selectedProfile={selectedProfile}
                        onSendText={handleSendText}
                        shouldAnimateResponse={shouldAnimateResponse}
                        onResponseIndexChanged={handleResponseIndexChanged}
                        onResponseAnimationComplete={handleResponseAnimationComplete}
                    />
                );
            default:
                return <div>Unknown view: {currentView}</div>;
        }
    };

    const viewClassMap = {
        assistant: 'assistant-view',
        onboarding: 'onboarding-view',
        customize: 'settings-view',
        help: 'help-view',
        history: 'history-view',
    };
    const mainContentClass = `main-content ${viewClassMap[currentView] || 'with-border'}`;

    return (
        <div className="window-container">
            <div className="container">
                <AppHeader
                    currentView={currentView}
                    statusText={statusText}
                    startTime={startTime}
                    onCustomizeClick={handleCustomizeClick}
                    onHelpClick={handleHelpClick}
                    onHistoryClick={handleHistoryClick}
                    onCloseClick={handleClose}
                    onBackClick={handleBackClick}
                    onHideToggleClick={handleHideToggle}
                    isClickThrough={isClickThrough}
                />
                <div className={mainContentClass}>
                    <div className="view-container">{renderCurrentView()}</div>
                </div>
            </div>
        </div>
    );
}

export default CheatingDaddyApp;
