import { useEffect, useRef } from 'react';
import { COLLECTIONS } from '../constants/data.js';
import { useStore } from '../context/StoreContext.jsx';
import { Hero } from '../components/Hero.jsx';
import { DishCard, RestaurantCard } from '../components/Cards.jsx';
import { safeImg } from '../utils/format.js';

export function HomeView({ onOpenDiscover, onOpenRestaurant, onNeedAuth }) {
  const { home, homeError, recentlyOrdered, refreshHome, toast } = useStore();
  const rootRef = useRef(null);
  const featuredRef = useRef(null);

  useEffect(() => {
    if (!rootRef.current) return;
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) {
          e.target.classList.add('in-view');
          io.unobserve(e.target);
        }
      });
    }, { threshold: 0.08 });
    rootRef.current.querySelectorAll('.reveal').forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, [home, recentlyOrdered]);

  const hasContent = home.featuredRestaurants.length || home.nearbyRestaurants.length || home.popularDishes.length || home.categories.length;

  if (homeError && !hasContent) {
    return (
      <div className="container page-pad">
        <div className="empty-state-lg">
          <h2>Could not load home feed</h2>
          <p className="muted">{homeError}</p>
          <button className="btn-primary" type="button" onClick={() => refreshHome()}>Try Again</button>
        </div>
      </div>
    );
  }

  const catIcons = ['/order/assets/biryani.jpg', '/order/assets/kebab.jpg', '/order/assets/pizza.jpg', '/order/assets/cake.jpg', '/order/assets/dosa.jpg'];
  const cats = home.categories.length
    ? home.categories
    : [{ name: 'Biryani' }, { name: 'Pizza' }, { name: 'Kebab' }, { name: 'Momos' }, { name: 'Dosa' }, { name: 'Desserts' }];
  const offers = [...(home.specialOffers || []), ...(home.banners || [])];

  return (
    <div ref={rootRef}>
      <Hero
        onExploreQuery={(q) => onOpenDiscover?.({ query: q })}
        onBrowse={() => featuredRef.current?.scrollIntoView({ behavior: 'smooth' })}
      />

      <section className="section">
        <div className="container">
          <div className="section-head">
            <h2>Food Categories</h2>
            <button className="link-btn" type="button" onClick={() => onOpenDiscover?.({})}>Explore all →</button>
          </div>
          <div className="category-strip">
            {cats.map((c, i) => (
              <button key={c.id || c.name} className="cat-pill" type="button" onClick={() => onOpenDiscover?.({ query: c.name })}>
                <img src={safeImg(c.image_url || c.imageUrl, catIcons[i % catIcons.length])} alt="" loading="lazy" />
                <span>{c.name}</span>
              </button>
            ))}
          </div>
        </div>
      </section>

      {recentlyOrdered.length > 0 && (
        <section className="section reveal">
          <div className="container">
            <div className="section-head"><h2>Order Again</h2><span className="sub">From your recent orders</span></div>
            <div className="card-grid">
              {recentlyOrdered.slice(0, 4).map((d, i) => (
                <DishCard key={d.food_item_id || i} dish={d} idx={i} onNeedAuth={onNeedAuth} />
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="section reveal">
        <div className="container">
          <div className="section-head">
            <h2>Popular Near You</h2>
            <span className="sub">Verified halal kitchens delivering fresh</span>
          </div>
          <div className="card-grid">
            {home.nearbyRestaurants.length
              ? home.nearbyRestaurants.map((r, i) => (
                <RestaurantCard key={r.id} restaurant={r} fallbackImg={COLLECTIONS[i % COLLECTIONS.length].img} onOpen={onOpenRestaurant} onNeedAuth={onNeedAuth} />
              ))
              : <div className="empty-state">No approved restaurants available yet.</div>}
          </div>
        </div>
      </section>

      <section className="section reveal">
        <div className="container">
          <div className="section-head">
            <h2>Trending Dishes</h2>
            <span className="sub">Most ordered right now</span>
          </div>
          <div className="card-grid">
            {home.popularDishes.length
              ? home.popularDishes.map((d, i) => (
                <DishCard key={d.id || i} dish={d} idx={i} onNeedAuth={onNeedAuth} />
              ))
              : <div className="empty-state">No trending dishes found yet.</div>}
          </div>
        </div>
      </section>

      <section className="section reveal">
        <div className="container">
          <div className="section-head">
            <h2>Signature Collections</h2>
            <span className="sub">Indian · Street · Fast · South Indian · Desserts · Beverages · Grill · International</span>
          </div>
          <div className="collections-grid">
            {COLLECTIONS.map((c) => (
              <button key={c.label} className="col-card" type="button" onClick={() => onOpenDiscover?.({ query: c.q })}>
                <img src={c.img} alt={c.label} loading="lazy" />
                <div className="col-overlay"><span>{c.tag}</span><h3>{c.label}</h3></div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {offers.length > 0 && (
        <section className="section reveal">
          <div className="container">
            <div className="section-head">
              <h2>Special Offers & Coupons</h2>
              <span className="sub">Tap any coupon code to copy for checkout</span>
            </div>
            <div className="offers-grid">
              {offers.map((o, idx) => (
                <div key={o.id || o.code || idx} className="offer-card">
                  <span className="eyebrow">{o.code ? 'Coupon Code' : 'Special Offer'}</span>
                  <h3>{o.title || o.code}</h3>
                  <p className="muted">{o.description || o.subtitle || ''}</p>
                  {o.code && (
                    <button
                      type="button"
                      className="coupon-code"
                      onClick={() => {
                        navigator.clipboard?.writeText(o.code).catch(() => {});
                        toast(`Copied coupon ${o.code}`);
                      }}
                    >
                      {o.code} · Copy
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      <section className="section reveal" ref={featuredRef} id="featuredSection">
        <div className="container">
          <div className="section-head">
            <h2>Featured Restaurants</h2>
            <button className="link-btn" type="button" onClick={() => onOpenDiscover?.({})}>See all →</button>
          </div>
          <div className="card-grid">
            {home.featuredRestaurants.length
              ? home.featuredRestaurants.map((r, i) => (
                <RestaurantCard key={r.id} restaurant={r} fallbackImg={COLLECTIONS[(i + 2) % COLLECTIONS.length].img} onOpen={onOpenRestaurant} onNeedAuth={onNeedAuth} />
              ))
              : <div className="empty-state">No featured restaurants yet.</div>}
          </div>
        </div>
      </section>

      {home.recommendedRestaurants.length > 0 && (
        <section className="section reveal">
          <div className="container">
            <div className="section-head"><h2>Recommended For You</h2><span className="sub">Hand-picked halal favorites</span></div>
            <div className="card-grid">
              {home.recommendedRestaurants.map((r, i) => (
                <RestaurantCard key={r.id} restaurant={r} fallbackImg={COLLECTIONS[(i + 4) % COLLECTIONS.length].img} onOpen={onOpenRestaurant} onNeedAuth={onNeedAuth} />
              ))}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
