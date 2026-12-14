import { NavLink, Outlet } from 'react-router';
import type { ProfessionsResponse } from '../../src/shared/api.ts';
import { isGathering } from '../../src/shared/gathering.ts';
import { useApi } from './api.ts';
import { Icon } from './ui.tsx';

export function useProfessions() {
  const [res] = useApi<ProfessionsResponse>('/api/professions');
  const professions = res.state === 'ok' ? res.data.professions : [];
  const crafting = professions.filter((p) => p.enabled && !isGathering(p));
  const gathering = professions.filter((p) => p.enabled && isGathering(p));
  return { res, professions, crafting, gathering };
}

function Credit() {
  return (
    <a href="https://foreverdb.net">
      Data by <img src="/foreverdb-logo.svg" alt="" width="16" height="16" /> ForeverDB.net
    </a>
  );
}

function GitHub() {
  return (
    <a href="https://github.com/himmelreich-it/tinker-forever" target="_blank" rel="noopener">
      Source on GitHub
    </a>
  );
}

export function Layout() {
  const { res, crafting, gathering } = useProfessions();
  const craft = crafting[0]?.slug ?? 'alchemy';
  const gather = gathering[0]?.slug ?? 'herbalism';
  const data = res.state === 'ok' ? res.data.data : null;
  return (
    <div className="app">
      <nav className="side" aria-label="Main">
        <NavLink to="/" className="brand" end>
          <svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
            <circle cx="20" cy="20" r="18" fill="#2b1f10" stroke="#c9a24a" strokeWidth="2" />
            <path
              d="M20 9v4M20 27v4M9 20h4M27 20h4M12.2 12.2l2.8 2.8M25 25l2.8 2.8M12.2 27.8l2.8-2.8M25 15l2.8-2.8"
              stroke="#e8b923"
              strokeWidth="2.4"
              strokeLinecap="round"
            />
            <circle cx="20" cy="20" r="5.5" fill="none" stroke="#e8b923" strokeWidth="2.4" />
          </svg>
          <div>
            <div className="cz brand-name">Tinker Forever</div>
            <div className="muted brand-sub">{data?.house ? `${data.region.toUpperCase()} · ${data.house.name} AH` : 'WoW: Forever'}</div>
          </div>
        </NavLink>
        <div className="nav">
          <NavLink to={`/recipes/${craft}`}>
            <Icon name="flask" />
            Recipes
          </NavLink>
          <NavLink to={`/skills/${craft}`}>
            <Icon name="steps" />
            By skill level
          </NavLink>
          <NavLink to={`/gathering/${gather}`}>
            <Icon name="leaf" />
            Gathering
          </NavLink>
          <NavLink to="/materials">
            <Icon name="box" />
            Materials
          </NavLink>
          <NavLink to="/flips">
            <Icon name="swap" />
            Vendor flips
          </NavLink>
          <NavLink to="/trader">
            <Icon name="coins" />
            Trader
          </NavLink>
          <NavLink to="/status">
            <Icon name="pulse" />
            Status
          </NavLink>
        </div>
        <div className="side-foot muted">
          <Credit />
          <span>Prices: Blizzard AH</span>
          <GitHub />
        </div>
      </nav>
      <main>
        <Outlet />
        <footer className="footer-phone muted">
          <Credit />
          <GitHub />
        </footer>
      </main>
    </div>
  );
}
