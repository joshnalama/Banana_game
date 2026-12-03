import { useEffect, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { eventBus } from '../services/eventBus.js';

export default function TelemetryDrawer({ isOpen, onClose }) {
  const [logs, setLogs] = useState(() => eventBus.getAuditHistory().slice(-15).reverse());

  useEffect(() => {
    if (!isOpen) return;
    setLogs(eventBus.getAuditHistory().slice(-15).reverse());

    const timer = setInterval(() => {
      setLogs(eventBus.getAuditHistory().slice(-15).reverse());
    }, 600);
    return () => clearInterval(timer);
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          className="telemetry-drawer"
          initial={{ x: 360, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={{ x: 360, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 320, damping: 28 }}
        >
          <div className="telemetry-drawer-header">
            <div>
              <span className="telemetry-live-dot">● LIVE EDA EVENT BUS</span>
              <h3>System Event Telemetry</h3>
            </div>
            <button className="telemetry-close-btn" onClick={onClose} aria-label="Close telemetry drawer">
              ✕
            </button>
          </div>

          <div className="telemetry-pills-summary">
            <span>HMAC-SHA256</span>
            <span>Web Audio Synth</span>
            <span>SSE Stream</span>
          </div>

          <div className="telemetry-log-list">
            {logs.length === 0 ? (
              <p className="telemetry-empty">Interact with the UI to observe live CustomEventBus signals.</p>
            ) : (
              logs.map((entry, idx) => (
                <div key={`${entry.timestamp}-${idx}`} className="telemetry-log-item">
                  <div className="telemetry-log-top">
                    <code className="telemetry-event-name">{entry.event}</code>
                    <span className="telemetry-time">
                      {new Date(entry.timestamp).toLocaleTimeString()}
                    </span>
                  </div>
                  <pre className="telemetry-payload">
                    {JSON.stringify(entry.payload)}
                  </pre>
                </div>
              ))
            )}
          </div>

          <div className="telemetry-drawer-footer">
            <button
              className="action-btn-ghost"
              style={{ width: '100%', padding: '8px 12px', fontSize: '0.85rem' }}
              onClick={() => {
                eventBus.auditHistory = [];
                setLogs([]);
              }}
            >
              Clear Audit Buffer
            </button>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
