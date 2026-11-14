import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import { ChevronRight, Home } from 'lucide-react';

interface BreadcrumbItem {
  label: string;
  path: string;
  isCurrent: boolean;
}

export const Breadcrumbs: React.FC = () => {
  const location = useLocation();
  const pathnames = location.pathname.split('/').filter((x) => x);

  const getBreadcrumbs = (): BreadcrumbItem[] => {
    const items: BreadcrumbItem[] = [
      { label: 'SOC', path: '/dashboard', isCurrent: pathnames.length === 0 },
    ];

    let currentPath = '';
    pathnames.forEach((name, index) => {
      currentPath += `/${name}`;
      const isCurrent = index === pathnames.length - 1;

      // Format segment labels nicely
      let formattedLabel = name
        .split('-')
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');

      if (name.startsWith('inc-') || name.startsWith('INC-')) {
        formattedLabel = name.toUpperCase();
      }

      items.push({
        label: formattedLabel,
        path: currentPath,
        isCurrent,
      });
    });

    return items;
  };

  const breadcrumbs = getBreadcrumbs();

  return (
    <nav className="flex items-center space-x-1.5 text-xs text-neutral-400 select-none">
      {breadcrumbs.map((crumb, idx) => (
        <React.Fragment key={crumb.path}>
          {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-neutral-600 shrink-0" />}
          {crumb.isCurrent ? (
            <span className="font-semibold text-neutral-200 truncate max-w-xs">{crumb.label}</span>
          ) : (
            <Link
              to={crumb.path}
              className="hover:text-indigo-400 transition-colors flex items-center gap-1 truncate max-w-xs"
            >
              {idx === 0 && <Home className="w-3 h-3 text-neutral-500" />}
              <span>{crumb.label}</span>
            </Link>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
};

