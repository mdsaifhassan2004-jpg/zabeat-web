import { useCallback, useEffect, useState } from 'react';
import { DISCOVER_SUGGESTIONS } from '../constants/data.js';
import { zabeatApi } from '../api.js';
import { useStore } from '../context/StoreContext.jsx';
import { DishCard, RestaurantCard } from '../components/Cards.jsx';

export function DiscoverView({ filters, setFilters, onOpenRestaurant, onNeedAuth }) {
  const { activeAddress } = useStore();
  const [inputVal, setInputVal] = useState(filters.query || '');
  const [results, setResults] = useState({ restaurants: [], foodItems: [], pagination: { page: 1, limit: 12, total: 0 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setInputVal(filters.query || '');
  }, [filters.query]);

  const fetchResults = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const data = await zabeatApi.searchRestaurants({
        query: filters.query,
        cuisine: filters.cuisine,
        priceTier: filters.priceTier || undefined,
        minRating: filters.minRating || undefined,
        halalVerified: filters.halalVerified,
        openNow: filters.openNow,
        sort: filters.sort,
        page: filters.page,
        limit: 12,
        lat: activeAddress?.latitude ?? undefined,
        lng: activeAddress?.longitude ?? undefined,
      });
      setResults({
        restaurants: data.restaurants || [],
        foodItems: data.foodItems || [],
        pagination: data.pagination || { page: filters.page, limit: 12, total: (data.restaurants || []).length },
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters, activeAddress]);

  useEffect(() => {
    fetchResults();
  }, [fetchResults]);

  const resetAll = () => {
    setInputVal('');
    setFilters({ query: '', cuisine: '', priceTier: '', minRating: '', halalVerified: false, openNow: false, sort: 'recommended', page: 1 });
  };

  const totalPages = Math.max(1, Math.ceil((results.pagination.total || 0) / (results.pagination.limit || 12)));

  return (
    <div className="container page-pad">
      <div className="section-head">
        <div>
          <h1 style={{ margin: '0 0 4px' }}>Explore Restaurants & Dishes</h1>
          <span className="sub">Search by dish, restaurant, or cuisine with live filters</span>
        </div>
        <select
          className="select-ctrl"
          aria-label="Sort results"
          value={filters.sort}
          onChange={(e) => setFilters((prev) => ({ ...prev, sort: e.target.value, page: 1 }))}
        >
          <option value="recommended">Sort: Recommended</option>
          <option value="rating">Sort: Top Rated</option>
          <option value="popular">Sort: Most Popular</option>
          <option value="delivery_time">Sort: Fastest Delivery</option>
          <option value="price_low">Sort: Price Low to High</option>
        </select>
      </div>

      <div className="panel-card" style={{ marginBottom: 20 }}>
        <form
          className="discover-search-row"
          onSubmit={(e) => {
            e.preventDefault();
            setFilters((prev) => ({ ...prev, query: inputVal.trim(), page: 1 }));
          }}
        >
          <input
            type="text"
            inputMode="search"
            value={inputVal}
            onChange={(e) => setInputVal(e.target.value)}
            placeholder="Search biryani, pizza, restaurant name..."
            autoComplete="off"
          />
          <button className="btn-primary" type="submit">Search</button>
          <button className="btn-ghost" type="button" onClick={resetAll}>Reset</button>
        </form>
        <div className="chip-row" style={{ marginTop: 12 }}>
          <span className="muted" style={{ fontSize: '0.8rem' }}>Try:</span>
          {DISCOVER_SUGGESTIONS.map((s) => (
            <button
              key={s}
              type="button"
              className={`filter-chip ${filters.query.toLowerCase() === s.toLowerCase() ? 'active' : ''}`}
              onClick={() => setFilters((prev) => ({ ...prev, query: s, page: 1 }))}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="chip-row" style={{ marginTop: 10 }}>
          <button type="button" className={`filter-chip ${filters.openNow ? 'active' : ''}`} onClick={() => setFilters((prev) => ({ ...prev, openNow: !prev.openNow, page: 1 }))}>Open Now</button>
          <button type="button" className={`filter-chip ${filters.halalVerified ? 'active' : ''}`} onClick={() => setFilters((prev) => ({ ...prev, halalVerified: !prev.halalVerified, page: 1 }))}>✓ Halal Verified</button>
          <button type="button" className={`filter-chip ${filters.minRating === '4' ? 'active' : ''}`} onClick={() => setFilters((prev) => ({ ...prev, minRating: prev.minRating === '4' ? '' : '4', page: 1 }))}>★ 4.0+</button>
          <button type="button" className={`filter-chip ${filters.priceTier === '2' ? 'active' : ''}`} onClick={() => setFilters((prev) => ({ ...prev, priceTier: prev.priceTier === '2' ? '' : '2', page: 1 }))}>Budget (₹₹)</button>
        </div>
      </div>

      {loading ? (
        <div className="empty-state">Loading results...</div>
      ) : error ? (
        <div className="empty-state-lg">
          <h3>Could not load restaurants</h3>
          <p className="muted">{error}</p>
          <button className="btn-primary" type="button" onClick={fetchResults}>Retry</button>
        </div>
      ) : !results.restaurants.length && !results.foodItems.length ? (
        <div className="empty-state-lg">
          <h3>No matching restaurants or dishes</h3>
          <p className="muted">Try another search term or clear active filters.</p>
          <button className="btn-outline" type="button" onClick={resetAll}>Reset Filters</button>
        </div>
      ) : (
        <>
          {results.foodItems.length > 0 && (
            <>
              <h2 style={{ margin: '0 0 12px' }}>Matching Dishes ({results.foodItems.length})</h2>
              <div className="card-grid" style={{ marginBottom: 28 }}>
                {results.foodItems.map((d, i) => <DishCard key={d.id || i} dish={d} idx={i} onNeedAuth={onNeedAuth} />)}
              </div>
            </>
          )}
          {results.restaurants.length > 0 && (
            <>
              <h2 style={{ margin: '0 0 12px' }}>Restaurants ({results.pagination.total || results.restaurants.length})</h2>
              <div className="card-grid">
                {results.restaurants.map((r) => <RestaurantCard key={r.id} restaurant={r} onOpen={onOpenRestaurant} onNeedAuth={onNeedAuth} />)}
              </div>
            </>
          )}
          {totalPages > 1 && (
            <div className="pagination-row">
              <button className="btn-ghost btn-sm" type="button" disabled={filters.page <= 1} onClick={() => setFilters((prev) => ({ ...prev, page: prev.page - 1 }))}>← Prev</button>
              <span className="muted">Page {filters.page} of {totalPages}</span>
              <button className="btn-ghost btn-sm" type="button" disabled={filters.page >= totalPages} onClick={() => setFilters((prev) => ({ ...prev, page: prev.page + 1 }))}>Next →</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
