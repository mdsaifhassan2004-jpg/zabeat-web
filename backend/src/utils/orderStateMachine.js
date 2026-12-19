export const ORDER_STATUSES = [
  'pending',
  'confirmed',
  'preparing',
  'ready_for_pickup',
  'assigned_to_delivery_partner',
  'picked_up',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'refunded',
];

export const ORDER_TRANSITIONS = {
  pending: ['confirmed', 'cancelled'],
  confirmed: ['preparing', 'cancelled'],
  preparing: ['ready_for_pickup', 'cancelled'],
  ready_for_pickup: ['assigned_to_delivery_partner', 'cancelled'],
  assigned_to_delivery_partner: ['picked_up', 'ready_for_pickup', 'cancelled'],
  picked_up: ['out_for_delivery', 'delivered', 'cancelled'],
  out_for_delivery: ['delivered', 'cancelled'],
  delivered: ['refunded'],
  cancelled: ['refunded'],
  refunded: [],
};

// Which roles may execute a transition (in addition to resource ownership checks).
export const TRANSITION_ROLES = {
  'pending->confirmed': ['restaurant_owner', 'admin', 'super_admin', 'system'],
  'pending->cancelled': ['customer', 'restaurant_owner', 'admin', 'super_admin'],
  'confirmed->preparing': ['restaurant_owner', 'admin', 'super_admin'],
  'confirmed->cancelled': ['customer', 'restaurant_owner', 'admin', 'super_admin'],
  'preparing->ready_for_pickup': ['restaurant_owner', 'admin', 'super_admin'],
  'preparing->cancelled': ['restaurant_owner', 'admin', 'super_admin'],
  'ready_for_pickup->assigned_to_delivery_partner': ['delivery_partner', 'admin', 'super_admin', 'restaurant_owner'],
  'ready_for_pickup->cancelled': ['admin', 'super_admin'],
  'assigned_to_delivery_partner->picked_up': ['delivery_partner', 'admin', 'super_admin'],
  'assigned_to_delivery_partner->ready_for_pickup': ['delivery_partner', 'admin', 'super_admin'],
  'assigned_to_delivery_partner->cancelled': ['admin', 'super_admin'],
  'picked_up->out_for_delivery': ['delivery_partner', 'admin', 'super_admin'],
  'picked_up->delivered': ['delivery_partner', 'admin', 'super_admin'],
  'picked_up->cancelled': ['admin', 'super_admin'],
  'out_for_delivery->delivered': ['delivery_partner', 'admin', 'super_admin'],
  'out_for_delivery->cancelled': ['admin', 'super_admin'],
  'delivered->refunded': ['admin', 'super_admin'],
  'cancelled->refunded': ['admin', 'super_admin'],
};

export function canTransitionOrder(fromStatus, toStatus, role) {
  const allowedNext = ORDER_TRANSITIONS[fromStatus] || [];
  if (!allowedNext.includes(toStatus)) {
    return { allowed: false, reason: `Cannot transition order from '${fromStatus}' to '${toStatus}'.` };
  }
  const key = `${fromStatus}->${toStatus}`;
  const roles = TRANSITION_ROLES[key] || [];
  if (!roles.includes(role)) {
    return { allowed: false, reason: `Role '${role}' is not permitted to transition order from '${fromStatus}' to '${toStatus}'.` };
  }
  return { allowed: true };
}
