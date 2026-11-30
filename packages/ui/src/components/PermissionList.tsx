import { describePermission, PERMISSIONS, type Permission } from '@once/spec';

export interface PermissionListProps {
  permissions: Permission[];
  /** Recipe `sites`, shown for `act.sites`. */
  sites?: string[];
  /** Hosts of the recipe's URL inputs, shown for `net.fetch`. */
  urlInputs?: string[];
}

export function PermissionList({ permissions, sites = [], urlInputs = [] }: PermissionListProps) {
  if (!permissions.length) return <p className="once-muted">No special permissions.</p>;
  const hostsFor = (p: Permission) => (PERMISSIONS[p].hosts === 'sites' ? sites : PERMISSIONS[p].hosts === 'url_inputs' ? urlInputs : []);
  return (
    <ul className="once-perms">
      {permissions.map((p) => <li key={p}>{describePermission(p, hostsFor(p))}</li>)}
    </ul>
  );
}
