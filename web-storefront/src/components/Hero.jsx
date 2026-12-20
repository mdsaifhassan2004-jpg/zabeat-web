import { useEffect, useRef, useState } from 'react';
import { HERO_SCENES } from '../constants/data.js';
import { useStore } from '../context/StoreContext.jsx';

export function Hero({ onExploreQuery, onBrowse }) {
  const { home } = useStore();
  const [sceneIdx, setSceneIdx] = useState(0);
  const [swapping, setSwapping] = useState(false);
  const stageRef = useRef(null);
  const frameRef = useRef(null);
  const canvasRef = useRef(null);
  const touchXRef = useRef(0);
  const timerRef = useRef(null);

  const scene = HERO_SCENES[sceneIdx] || HERO_SCENES[0];

  const changeScene = (nextIdx) => {
    const resolved = (nextIdx + HERO_SCENES.length) % HERO_SCENES.length;
    setSwapping(true);
    setTimeout(() => {
      setSceneIdx(resolved);
      setSwapping(false);
    }, 180);
  };

  useEffect(() => {
    const start = () => {
      clearInterval(timerRef.current);
      if (document.body.classList.contains('lite-motion') || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
      timerRef.current = setInterval(() => {
        setSwapping(true);
        setTimeout(() => {
          setSceneIdx((prev) => (prev + 1) % HERO_SCENES.length);
          setSwapping(false);
        }, 180);
      }, 4600);
    };
    start();
    return () => clearInterval(timerRef.current);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let rafId = 0;
    let w = 0;
    let h = 0;
    const particles = Array.from({ length: 22 }, () => ({
      x: Math.random(), y: Math.random(), r: 1.4 + Math.random() * 2.4, v: 0.0005 + Math.random() * 0.0009, a: 0.2 + Math.random() * 0.5,
    }));
    const resize = () => {
      w = canvas.width = canvas.offsetWidth || window.innerWidth;
      h = canvas.height = canvas.offsetHeight || 520;
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });
    const tick = () => {
      if (!document.body.classList.contains('lite-motion') && !document.hidden) {
        ctx.clearRect(0, 0, w, h);
        for (const p of particles) {
          p.y -= p.v;
          if (p.y < -0.05) { p.y = 1.05; p.x = Math.random(); }
          ctx.beginPath();
          ctx.arc(p.x * w, p.y * h, p.r, 0, Math.PI * 2);
          ctx.fillStyle = `rgba(255, 142, 60, ${p.a * 0.42})`;
          ctx.fill();
        }
      }
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', resize);
    };
  }, []);

  const chipPositions = [
    { top: '10%', left: '4%', animationDelay: '0s' },
    { top: '22%', right: '2%', animationDelay: '0.9s' },
    { bottom: '22%', left: '2%', animationDelay: '1.7s' },
  ];

  const kitchenCount = home.nearbyRestaurants.length || home.featuredRestaurants.length || 0;
  const dishCount = home.popularDishes.length || 0;

  return (
    <section className="hero" id="hero">
      <canvas ref={canvasRef} className="steam-canvas" aria-hidden="true" />
      <div className="container hero-grid">
        <div className="hero-copy">
          <div className="eyebrow"><span className="pulse-dot" /> Verified Halal Culinary Experience</div>
          <h1 className="hero-title">{scene.title}<br /><span>{scene.accent}</span></h1>
          <p className="hero-desc">{scene.desc}</p>
          <div className="hero-actions">
            <button className="btn-primary" type="button" onClick={() => onExploreQuery?.(scene.query)}>Order This Dish</button>
            <button className="btn-outline" type="button" onClick={onBrowse}>Browse Kitchens</button>
          </div>
          <div className="hero-stats">
            <div><strong>{kitchenCount}+</strong><span>Approved Kitchens</span></div>
            <div><strong>{dishCount}+</strong><span>Curated Dishes</span></div>
            <div><strong>Verified</strong><span>Halal Badges</span></div>
          </div>
        </div>

        <div
          ref={stageRef}
          className="hero-stage"
          data-anim={scene.key}
          data-steam={scene.steam ? 'true' : 'false'}
          onTouchStart={(e) => { touchXRef.current = e.changedTouches[0].screenX; }}
          onTouchEnd={(e) => {
            const dx = e.changedTouches[0].screenX - touchXRef.current;
            if (Math.abs(dx) > 40) changeScene(sceneIdx + (dx < 0 ? 1 : -1));
          }}
          onPointerMove={(e) => {
            if (document.body.classList.contains('lite-motion') || e.pointerType !== 'mouse' || !stageRef.current || !frameRef.current) return;
            const rect = stageRef.current.getBoundingClientRect();
            const rx = ((e.clientY - rect.top) / rect.height - 0.5) * -10;
            const ry = ((e.clientX - rect.left) / rect.width - 0.5) * 10;
            frameRef.current.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
          }}
          onPointerLeave={() => { if (frameRef.current) frameRef.current.style.transform = ''; }}
        >
          <div className="orbit orbit-1" aria-hidden="true" />
          <div className="orbit orbit-2" aria-hidden="true" />
          <div className="stage-effects" aria-hidden="true">
            {scene.ripple && (
              <>
                <div className="ripple-ring" />
                <div className="ripple-ring" style={{ animationDelay: '1.2s' }} />
              </>
            )}
          </div>
          <div className="steam-group" aria-hidden="true">
            <span className="steam s1" />
            <span className="steam s2" />
            <span className="steam s3" />
          </div>
          <div ref={frameRef} className={`dish-frame ${swapping ? 'swap-out' : ''}`}>
            <img src={scene.img} alt={`${scene.title} ${scene.accent}`} decoding="async" />
          </div>
          <div className="floating-ingredients" aria-hidden="true">
            {scene.tags.map((tag, i) => (
              <span key={tag} className="ing-chip" style={chipPositions[i % chipPositions.length]}>{tag}</span>
            ))}
          </div>
          <div className="hero-controls">
            <button className="ctrl-btn" type="button" aria-label="Previous dish" onClick={() => changeScene(sceneIdx - 1)}>‹</button>
            <div className="hero-dots" role="tablist" aria-label="Hero dishes">
              {HERO_SCENES.map((s, i) => (
                <button
                  key={s.key}
                  className={`hero-dot ${i === sceneIdx ? 'active' : ''}`}
                  type="button"
                  role="tab"
                  aria-label={s.accent}
                  onClick={() => changeScene(i)}
                />
              ))}
            </div>
            <button className="ctrl-btn" type="button" aria-label="Next dish" onClick={() => changeScene(sceneIdx + 1)}>›</button>
          </div>
        </div>
      </div>
    </section>
  );
}
