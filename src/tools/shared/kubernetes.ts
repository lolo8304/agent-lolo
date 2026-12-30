import { z } from 'zod';
export const resource = z.enum(['pods', 'deployments', 'services', 'namespaces', 'nodes', 'events', 'replicasets', 'statefulsets', 'daemonsets', 'jobs', 'cronjobs', 'ingresses', 'persistentvolumeclaims']);
