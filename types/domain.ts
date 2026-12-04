export type UserRole = 'customer' | 'vendor' | 'admin';

export type SubscriptionPlan = 'free' | 'premium';

export type PizzaCategory =
  | 'Classic Pizzas'
  | 'Vegetarian Pizzas'
  | 'Meat Lovers'
  | 'Specialty / Gourmet Pizzas'
  | 'Sides & Appetizers'
  | 'Beverages & Desserts';

export type MenuItemStatus = 'pending' | 'approved' | 'rejected' | 'inactive';

export type OrderStatus = 'pending' | 'accepted' | 'rejected' | 'cancelled';

export type PaymentMethod =
  | 'stripe'
  | 'card'
  | 'bkash'
  | 'nagad'
  | 'rocket'
  | 'visa'
  | 'mastercard'
  | 'amex';

export type OrderPaymentMethod = 'bkash' | 'nagad' | 'rocket' | 'visa' | 'mastercard' | 'amex';

export interface UserDoc {
  id: string;
  name: string;
  email: string;
  passwordHash?: string | null;
  image?: string;
  role: UserRole;
  isBlocked: boolean;
  businessName?: string;
  subscriptionPlan: SubscriptionPlan;
  subscriptionExpiresAt?: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  createdAt: string;
}

export interface SanitizedUser {
  id: string;
  name: string;
  email: string;
  image?: string;
  role: UserRole;
  isBlocked: boolean;
  businessName?: string;
  subscriptionPlan: SubscriptionPlan;
  subscriptionExpiresAt?: string | null;
  createdAt: string;
}

export interface MenuItemDoc {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorPlan: SubscriptionPlan;
  itemName: string;
  category: PizzaCategory;
  description: string;
  price: number;
  location: string;
  images: string[];
  status: MenuItemStatus;
  prepTime?: string;
  calories?: string;
  createdAt: string;
}

export interface OrderDoc {
  id: string;
  itemId: string;
  itemName: string;
  itemImage: string;
  itemPrice: number;
  vendorId: string;
  vendorName: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  deliveryDate: string;
  deliveryAddress: string;
  message: string;
  paymentMethod?: OrderPaymentMethod;
  paymentAccount?: string;
  status: OrderStatus;
  createdAt: string;
}

export interface TransactionDoc {
  id: string;
  vendorId: string;
  vendorName: string;
  plan: SubscriptionPlan;
  amount: number;
  currency: string;
  paymentMethod?: PaymentMethod;
  paymentAccount?: string;
  stripeSessionId: string;
  stripeSubscriptionId: string;
  status: 'succeeded' | 'failed' | 'cancelled';
  createdAt: string;
}

export interface ReviewDoc {
  id: string;
  itemId: string;
  userId: string;
  userName: string;
  rating: number;
  comment: string;
  createdAt: string;
}

export interface FavoriteDoc {
  userId: string;
  itemIds: string[];
}

export interface CheckoutSessionDoc {
  id: string;
  vendorId: string;
  vendorName: string;
  vendorEmail: string;
  plan: 'premium';
  amount: number;
  currency: string;
  paymentMethod?: PaymentMethod;
  paymentAccount?: string;
  status: 'open' | 'complete' | 'expired';
  paymentStatus: 'unpaid' | 'paid';
  subscriptionId: string;
  createdAt: string;
  expiresAt: string;
}

export interface SystemMetaDoc {
  key: string;
  adminClaimed: boolean;
  updatedAt: string;
}
