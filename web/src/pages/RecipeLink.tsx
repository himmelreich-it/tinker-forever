import type { ReactNode } from 'react';
import { Link } from 'react-router';

export const recipePath = (profession: string, id: number) => `/recipes/${profession}/${id}`;

/** A recipe's name, linking to its page. It keeps the colour of the text around it. */
export function RecipeLink({
  profession,
  id,
  className = '',
  children,
}: {
  profession: string;
  id: number;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link to={recipePath(profession, id)} className={`recipe-link ${className}`}>
      {children}
    </Link>
  );
}
