/**
 * MainView - Welcome screen with API key input
 * Migrated from Lit.js to React
 */
import React, { useState, useEffect, useImperativeHandle, forwardRef, useCallback } from 'react';
import './MainView.css';

const MainView = forwardRef(function MainView({
    onStart = () => {},
    onAPIKeyHelp = () => {},
    onLayoutModeChange = () => {},
}, ref) {
    const [apiKey, setApiKey] = useState('');
    const [isInitializing, setIsInitializing] = useState(false);
    const [showApiKeyError, setShowApiKeyError] = useState(false);

    // Load API key on mount
    useEffect(() => {
        const loadApiKey = async () => {
            const key = await window.cheatingDaddy.storage.getApiKey();
            setApiKey(key || '');
        };
        loadApiKey();

        // Set up IPC listener for initializing state
        if (window.electron?.ipcRenderer) {
            window.electron.ipcRenderer.on('session-initializing', (event, initializing) => {
                setIsInitializing(initializing);
            });
        }

        // Resize window for this view
        if (window.resizeLayout) {
            window.resizeLayout();
        }

        return () => {
            if (window.electron?.ipcRenderer) {
                window.electron.ipcRenderer.removeAllListeners('session-initializing');
            }
        };
    }, []);

    const handleStartClick = useCallback(() => {
        if (isInitializing) return;
        onStart();
    }, [isInitializing, onStart]);

    // Keyboard shortcut handler
    useEffect(() => {
        const handleKeydown = (e) => {
            const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
            const isStartShortcut = isMac ? e.metaKey && e.key === 'Enter' : e.ctrlKey && e.key === 'Enter';

            if (isStartShortcut) {
                e.preventDefault();
                handleStartClick();
            }
        };

        document.addEventListener('keydown', handleKeydown);
        return () => document.removeEventListener('keydown', handleKeydown);
    }, [isInitializing, onStart, handleStartClick]);

    // Expose triggerApiKeyError to parent component
    useImperativeHandle(ref, () => ({
        triggerApiKeyError: () => {
            setShowApiKeyError(true);
            setTimeout(() => setShowApiKeyError(false), 1000);
        }
    }));

    const handleInput = async (e) => {
        const value = e.target.value;
        setApiKey(value);
        await window.cheatingDaddy.storage.setApiKey(value);
        if (showApiKeyError) {
            setShowApiKeyError(false);
        }
    };

    const getStartButtonText = () => {
        const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
        const shortcut = isMac ? 'Cmd+Enter' : 'Ctrl+Enter';
        return (
            <>
                Start <span className="shortcut-hint">{shortcut}</span>
            </>
        );
    };

    return (
        <div className="main-view">
            <div className="welcome">Welcome</div>

            <div className="input-group">
                <input
                    type="password"
                    placeholder="Enter your Gemini API Key"
                    value={apiKey}
                    onChange={handleInput}
                    className={showApiKeyError ? 'api-key-error' : ''}
                />
                <button 
                    onClick={handleStartClick} 
                    className={`start-button ${isInitializing ? 'initializing' : ''}`}
                >
                    {getStartButtonText()}
                </button>
            </div>
            <p className="description">
                dont have an api key?{' '}
                <span onClick={onAPIKeyHelp} className="link">get one here</span>
            </p>
        </div>
    );
});

export default MainView;
