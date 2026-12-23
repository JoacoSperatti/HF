export default function PagePreloader({
  progress = 10,
  statusText = 'Preparando catálogo y recursos...',
  isExiting = false
}) {
  const safeProgress = Math.max(0, Math.min(100, Math.round(progress)));

  return (
    <div
      className={`hf-preloader${isExiting ? ' hf-preloader--exit' : ''}`}
      role="status"
      aria-live="polite"
      aria-busy={!isExiting}
      aria-label="Cargando HF Química"
    >
      <div className="hf-preloader-bubbles" aria-hidden="true">
        <span className="hf-preloader-bubble hf-preloader-bubble--1" />
        <span className="hf-preloader-bubble hf-preloader-bubble--2" />
        <span className="hf-preloader-bubble hf-preloader-bubble--3" />
        <span className="hf-preloader-bubble hf-preloader-bubble--4" />
      </div>

      <div className="hf-preloader-card">
        <div className="hf-preloader-logo-wrap">
          <span className="hf-preloader-ring" aria-hidden="true" />
          <img
            src="/favicon.png"
            alt="HF Química"
            className="hf-preloader-logo"
            width="76"
            height="76"
            decoding="async"
          />
        </div>

        <div className="hf-preloader-brand">
          <span className="hf-preloader-title">HF Química</span>
          <span className="hf-preloader-slogan">Limpieza &amp; Calidad</span>
        </div>

        <p className="hf-preloader-status">{statusText}</p>

        <div className="hf-preloader-progress-row">
          <div
            className="hf-preloader-bar-track"
            role="progressbar"
            aria-valuenow={safeProgress}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Progreso de carga"
          >
            <div
              className="hf-preloader-bar-fill"
              style={{ width: `${safeProgress}%` }}
            />
          </div>
          <span className="hf-preloader-percent">{safeProgress}%</span>
        </div>
      </div>
    </div>
  );
}
