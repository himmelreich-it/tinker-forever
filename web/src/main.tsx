import '@fontsource/alegreya-sans/400.css';
import '@fontsource/alegreya-sans/500.css';
import '@fontsource/alegreya-sans/700.css';
import '@fontsource/cinzel/500.css';
import '@fontsource/cinzel/600.css';
import '@fontsource/cinzel/700.css';
import './styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { Layout, useProfessions } from './Layout.tsx';
import { Flips } from './pages/Flips.tsx';
import { Gathering } from './pages/Gathering.tsx';
import { ItemPrices } from './pages/ItemPrices.tsx';
import { Materials } from './pages/Materials.tsx';
import { RecipeDetail } from './pages/RecipeDetail.tsx';
import { Recipes } from './pages/Recipes.tsx';
import { SkillLevels } from './pages/SkillLevels.tsx';
import { Status } from './pages/Status.tsx';
import { Trader } from './pages/Trader.tsx';

function Home() {
  const { res, crafting } = useProfessions();
  if (res.state === 'loading') return null;
  return <Navigate to={`/recipes/${crafting[0]?.slug ?? 'alchemy'}`} replace />;
}

function NotFound() {
  return (
    <>
      <h1>Not found</h1>
      <p className="muted">There's no page here.</p>
    </>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('no #root');
createRoot(root).render(
  <StrictMode>
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="recipes/:slug" element={<Recipes />} />
          <Route path="recipes/:slug/:id" element={<RecipeDetail />} />
          <Route path="skills/:slug" element={<SkillLevels />} />
          <Route path="gathering/:slug" element={<Gathering />} />
          <Route path="items/:id" element={<ItemPrices />} />
          <Route path="materials" element={<Materials />} />
          <Route path="flips" element={<Flips />} />
          <Route path="trader" element={<Trader />} />
          <Route path="status" element={<Status />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </BrowserRouter>
  </StrictMode>,
);
