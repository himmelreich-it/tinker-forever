import type { ReactNode } from 'react';
import { Link } from 'react-router';

export const itemPath = (id: number) => `/items/${id}`;

/** An item's name, linking to its price history. It keeps the colour of the text around it. */
export function ItemLink({ id, className = '', children }: { id: number; className?: string; children: ReactNode }) {
  return (
    <Link to={itemPath(id)} className={`recipe-link ${className}`}>
      {children}
    </Link>
  );
}
