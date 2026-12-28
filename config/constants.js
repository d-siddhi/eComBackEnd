const ORDER_TRANSITIONS = {
  placed: ['confirmed', 'cancelled'],
  confirmed: ['processing', 'cancelled'],
  processing: ['packed', 'cancelled'],
  packed: ['shipped', 'cancelled'],
  shipped: ['out_for_delivery', 'delivered', 'returned'],
  out_for_delivery: ['delivered', 'returned'],
  delivered: ['returned'],
  cancelled: [],
  returned: [],
};
const SHIPMENT_TRANSITIONS = {
  created: ['dispatched', 'cancelled'],
  dispatched: ['in_transit', 'out_for_delivery'],
  in_transit: ['out_for_delivery', 'failed_delivery', 'returned_to_sender'],
  out_for_delivery: ['delivered', 'failed_delivery'],
  failed_delivery: ['out_for_delivery', 'returned_to_sender'],
  delivered: [],
  returned_to_sender: [],
  cancelled: [],
};
/** The steps a delivery partner can record. Dispatch and returns to the warehouse stay with the store. */
const DELIVERY_STATUSES = ['out_for_delivery', 'delivered', 'failed_delivery'];
const RETURN_TRANSITIONS = {
  requested: ['under_review', 'info_requested', 'approved', 'rejected'],
  under_review: ['info_requested', 'approved', 'rejected'],
  info_requested: ['under_review', 'approved', 'rejected'],
  approved: ['item_received'],
  item_received: ['inspected'],
  inspected: ['refund_completed', 'replacement_completed', 'closed'],
  rejected: [],
  refund_completed: [],
  replacement_completed: [],
  closed: [],
};
const TICKET_TRANSITIONS = {
  open: ['assigned', 'in_progress', 'resolved', 'closed'],
  assigned: ['in_progress', 'pending', 'resolved', 'closed'],
  in_progress: ['pending', 'resolved', 'closed'],
  pending: ['in_progress', 'resolved', 'closed'],
  resolved: ['in_progress', 'closed'],
  closed: [],
};

module.exports = {
  DELIVERY_STATUSES,
  ORDER_TRANSITIONS, SHIPMENT_TRANSITIONS, RETURN_TRANSITIONS, TICKET_TRANSITIONS,
  PAYMENT_METHODS: ['cod', 'online'],
};
