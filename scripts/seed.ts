import { connectDatabase } from '../config/db.js';
import { env } from '../config/env.js';
import { hashPassword } from '../utils/crypto.js';
import type {
  MenuItemDoc,
  OrderDoc,
  ReviewDoc,
  TransactionDoc,
  UserDoc,
} from '../types/domain.js';

const IMG_HERO_MARGHERITA = '/src/assets/images/hero_artisan_pizza_1795961490227.jpg';
const IMG_OVERHEAD_BLANCO = '/src/assets/images/pizza_overhead_blanco_1796319561821.jpg';
const IMG_OVERHEAD_PEPPERONI = '/src/assets/images/pizza_overhead_pepperoni_1796319561945.jpg';
const IMG_OVERHEAD_TUSCANY = '/src/assets/images/pizza_overhead_tuscany_1796319563196.jpg';
const IMG_OVERHEAD_BBQ = '/src/assets/images/pizza_overhead_bbq_1796319564475.jpg';
const IMG_OVERHEAD_BEEF_FEAST = '/src/assets/images/pizza_overhead_beef_feast_1796319611505.jpg';
const IMG_OVERHEAD_TRUFFLE = '/src/assets/images/pizza_overhead_truffle_1796319612871.jpg';
const IMG_OVERHEAD_CHEESE = '/src/assets/images/pizza_overhead_cheese_1796319614081.jpg';
const IMG_BLANCO = '/src/assets/images/pizza_the_blanco_1795961491086.jpg';
const IMG_MEAT_LOVERS = '/src/assets/images/pizza_meat_lovers_1795961492458.jpg';
const IMG_TUSCANY_VEGGIE = '/src/assets/images/pizza_tuscany_veggie_1795961492344.jpg';
const IMG_BBQ_CHICKEN = '/src/assets/images/pizza_bbq_chicken_1795962873164.jpg';
const IMG_CHICAGO_CRUST = '/src/assets/images/pizza_chicago_crust_1795962874060.jpg';
const IMG_SIDES_KNOTS = '/src/assets/images/pizza_sides_knots_1795961492966.jpg';
const IMG_OVEN_EDITORIAL = '/src/assets/images/editorial_pizzeria_oven_1795961494082.jpg';

let seedPromise: Promise<void> | null = null;
let seededMode: 'mongodb' | 'memory' | null = null;

function isDuplicateKeyError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: unknown }).code;
  return code === 11000;
}

async function safeInsertOne<T extends object>(
  insertFn: (doc: T) => Promise<void>,
  doc: T
): Promise<void> {
  try {
    await insertFn(doc);
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;
  }
}

async function safeInsertMany<T extends object>(
  insertManyFn: (docs: T[]) => Promise<void>,
  insertOneFn: (doc: T) => Promise<void>,
  docs: T[]
): Promise<void> {
  if (docs.length === 0) return;
  try {
    await insertManyFn(docs);
  } catch (err) {
    if (!isDuplicateKeyError(err)) {
      throw err;
    }
    for (const doc of docs) {
      await safeInsertOne(insertOneFn, doc);
    }
  }
}

export async function ensureSeedData(): Promise<void> {
  const db = await connectDatabase();
  if (seededMode === db.mode) {
    return;
  }
  if (!seedPromise) {
    seedPromise = runSeedData()
      .then(() => {
        seededMode = db.mode;
      })
      .finally(() => {
        seedPromise = null;
      });
  }
  return seedPromise;
}

async function runSeedData(): Promise<void> {
  const db = await connectDatabase();
  const demoHash = env.SEED_DEMO_PASSWORD ? hashPassword(env.SEED_DEMO_PASSWORD) : null;
  const adminHash = env.ADMIN_PASSWORD ? hashPassword(env.ADMIN_PASSWORD) : null;

  const userCount = await db.users.countDocuments();
  if (userCount === 0) {
    const seedUsers: UserDoc[] = [
      {
        id: 'user-customer-1',
        name: 'Akeem Rahman',
        email: 'customer@pizzahub.bd',
        passwordHash: demoHash,
        image: '',
        role: 'customer',
        isBlocked: false,
        subscriptionPlan: 'free',
        subscriptionExpiresAt: null,
        createdAt: '2026-09-12T10:15:00Z',
      },
      {
        id: 'user-vendor-1',
        name: 'Tariq Hasan',
        email: 'vendor@pizzahub.bd',
        passwordHash: demoHash,
        image: '',
        role: 'vendor',
        isBlocked: false,
        businessName: 'Dhaka Woodfire Co.',
        subscriptionPlan: 'premium',
        subscriptionExpiresAt: '2027-09-15T00:00:00Z',
        createdAt: '2026-08-20T09:00:00Z',
      },
      {
        id: 'user-vendor-2',
        name: 'Nusrat Jahan',
        email: 'freevendor@pizzahub.bd',
        passwordHash: demoHash,
        image: '',
        role: 'vendor',
        isBlocked: false,
        businessName: 'Banani Crust Kitchen',
        subscriptionPlan: 'free',
        subscriptionExpiresAt: null,
        createdAt: '2026-10-02T14:30:00Z',
      },
      {
        id: 'user-vendor-3',
        name: 'Samira Chowdhury',
        email: 'hearth@pizzahub.bd',
        passwordHash: demoHash,
        image: '',
        role: 'vendor',
        isBlocked: false,
        businessName: 'Chattogram Bakehouse',
        subscriptionPlan: 'premium',
        subscriptionExpiresAt: '2027-06-01T00:00:00Z',
        createdAt: '2026-08-25T11:20:00Z',
      },
      {
        id: 'user-admin-1',
        name: 'Rafiqul Islam',
        email: env.ADMIN_EMAIL,
        passwordHash: adminHash,
        image: '',
        role: 'admin',
        isBlocked: false,
        subscriptionPlan: 'premium',
        subscriptionExpiresAt: null,
        createdAt: '2026-08-01T08:00:00Z',
      },
      {
        id: 'user-blocked-1',
        name: 'Farhan Ahmed',
        email: 'blocked@pizzahub.bd',
        passwordHash: demoHash,
        image: '',
        role: 'customer',
        isBlocked: true,
        subscriptionPlan: 'free',
        subscriptionExpiresAt: null,
        createdAt: '2026-10-18T16:45:00Z',
      },
    ];
    await safeInsertMany(
      (docs) => db.users.insertMany(docs),
      (doc) => db.users.insertOne(doc),
      seedUsers
    );
    await safeInsertOne((doc) => db.systemMeta.insertOne(doc), {
      key: 'adminBootstrap',
      adminClaimed: Boolean(adminHash || demoHash),
      updatedAt: new Date().toISOString(),
    });
  } else if (env.ADMIN_PASSWORD) {
    const adminUser = await db.users.findOne({ email: env.ADMIN_EMAIL });
    if (adminUser) {
      await db.users.updateOne(
        { id: adminUser.id },
        {
          passwordHash: hashPassword(env.ADMIN_PASSWORD),
        }
      );
    }
  }

  // Always create or update the three fixed assignment demo accounts
  const fixedDemoAccounts: UserDoc[] = [
    {
      id: 'user-demo-customer',
      name: 'Demo Customer',
      email: 'customer@pizzahub.com',
      passwordHash: demoHash,
      image: '',
      role: 'customer',
      isBlocked: false,
      subscriptionPlan: 'free',
      subscriptionExpiresAt: null,
      createdAt: '2026-09-01T09:00:00Z',
    },
    {
      id: 'user-demo-vendor',
      name: 'PizzaHub Official Vendor',
      email: 'vendor@pizzahub.com',
      passwordHash: demoHash,
      image: '',
      role: 'vendor',
      isBlocked: false,
      businessName: 'PizzaHub Official Kitchen',
      subscriptionPlan: 'free',
      subscriptionExpiresAt: null,
      createdAt: '2026-09-01T09:05:00Z',
    },
    {
      id: 'user-demo-admin',
      name: 'Platform Admin',
      email: 'admin@pizzahub.com',
      passwordHash: demoHash ?? adminHash,
      image: '',
      role: 'admin',
      isBlocked: false,
      subscriptionPlan: 'premium',
      subscriptionExpiresAt: null,
      createdAt: '2026-09-01T09:10:00Z',
    },
  ];

  for (const demoAccount of fixedDemoAccounts) {
    const existing = await db.users.findOne({ email: demoAccount.email });
    if (!existing) {
      await safeInsertOne((doc) => db.users.insertOne(doc), demoAccount);
    } else {
      const updates: Partial<UserDoc> = {
        role: demoAccount.role,
        isBlocked: false,
        subscriptionPlan:
          demoAccount.role === 'vendor' && existing.subscriptionPlan === 'premium'
            ? 'premium'
            : demoAccount.subscriptionPlan,
        ...(demoAccount.role === 'vendor' && !existing.businessName
          ? { businessName: demoAccount.businessName }
          : {}),
      };
      if (demoHash) {
        updates.passwordHash = demoHash;
      } else if (demoAccount.role === 'admin' && adminHash && !existing.passwordHash) {
        updates.passwordHash = adminHash;
      }
      await db.users.updateOne({ id: existing.id }, updates);
    }
  }

  const menuCount = await db.menuItems.countDocuments();
  if (menuCount === 0) {
    const seedMenu: MenuItemDoc[] = [
      {
        id: 'item-margherita',
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        vendorPlan: 'premium',
        itemName: 'The Margherita',
        category: 'Classic Pizzas',
        description:
          'Crushed plum tomatoes, fresh mozzarella, roasted cherry tomatoes, sliced black olives, sweet basil leaves, and extra virgin olive oil on our 48-hour fermented thin crust.',
        price: 790,
        location: 'Dhanmondi, Dhaka',
        images: [IMG_HERO_MARGHERITA, IMG_OVEN_EDITORIAL, IMG_BLANCO],
        status: 'approved',
        prepTime: '18 mins',
        calories: '780 kcal',
        createdAt: '2026-10-01T12:00:00Z',
      },
      {
        id: 'item-blanco',
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        vendorPlan: 'premium',
        itemName: 'The Blanco',
        category: 'Specialty / Gourmet Pizzas',
        description:
          'Whipped whole-milk ricotta, aged provolone, slow-roasted sweet garlic cloves, fresh rosemary, cracked black pepper, and truffle olive oil drizzle.',
        price: 950,
        location: 'Dhanmondi, Dhaka',
        images: [IMG_OVERHEAD_BLANCO, IMG_BLANCO],
        status: 'approved',
        prepTime: '20 mins',
        calories: '860 kcal',
        createdAt: '2026-10-03T12:00:00Z',
      },
      {
        id: 'item-hot-honey-pepperoni',
        vendorId: 'user-vendor-3',
        vendorName: 'Chattogram Bakehouse',
        vendorPlan: 'premium',
        itemName: 'Hot Honey Beef Pepperoni',
        category: 'Meat Lovers',
        description:
          'Double-cupped crispy beef pepperoni, spiced chicken sausage, melted mozzarella, crushed red chili flakes, and wildflower honey glaze.',
        price: 1090,
        location: 'GEC Circle, Chattogram',
        images: [IMG_OVERHEAD_PEPPERONI, IMG_MEAT_LOVERS],
        status: 'approved',
        prepTime: '22 mins',
        calories: '990 kcal',
        createdAt: '2026-10-05T12:00:00Z',
      },
      {
        id: 'item-tuscany-veggie',
        vendorId: 'user-vendor-3',
        vendorName: 'Chattogram Bakehouse',
        vendorPlan: 'premium',
        itemName: 'Tuscany Garden',
        category: 'Vegetarian Pizzas',
        description:
          'Roasted cremini mushrooms, Kalamata olives, sweet golden cherry tomatoes, shaved parmesan, and fresh baby arugula tossed in lemon herb oil.',
        price: 850,
        location: 'GEC Circle, Chattogram',
        images: [IMG_OVERHEAD_TUSCANY, IMG_TUSCANY_VEGGIE],
        status: 'approved',
        prepTime: '19 mins',
        calories: '720 kcal',
        createdAt: '2026-10-08T12:00:00Z',
      },
      {
        id: 'item-bbq-chicken',
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        vendorPlan: 'premium',
        itemName: 'Smoky BBQ Chicken Pizza',
        category: 'Specialty / Gourmet Pizzas',
        description:
          'Char-grilled chicken breast, shaved red onions, aged cheddar & mozzarella, smoky hickory barbecue glaze, and fresh dhonia over blistered wood-fired crust.',
        price: 990,
        location: 'Dhanmondi, Dhaka',
        images: [IMG_OVERHEAD_BBQ, IMG_BBQ_CHICKEN],
        status: 'approved',
        prepTime: '20 mins',
        calories: '890 kcal',
        createdAt: '2026-10-10T12:00:00Z',
      },
      {
        id: 'item-garlic-knots',
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        vendorPlan: 'premium',
        itemName: 'Roasted Garlic Parmesan Knots',
        category: 'Sides & Appetizers',
        description:
          'Six hand-tied wood-fired dough knots brushed with roasted garlic herb butter, aged parmesan, parsley, and warm San Marzano marinara dip.',
        price: 390,
        location: 'Dhanmondi, Dhaka',
        images: [IMG_SIDES_KNOTS, IMG_OVEN_EDITORIAL],
        status: 'approved',
        prepTime: '12 mins',
        calories: '440 kcal',
        createdAt: '2026-10-11T12:00:00Z',
      },
      {
        id: 'item-sunday-sausage',
        vendorId: 'user-vendor-2',
        vendorName: 'Banani Crust Kitchen',
        vendorPlan: 'free',
        itemName: 'Old Smokey Beef Feast',
        category: 'Meat Lovers',
        description:
          'Smoked beef salami, caramelized onions, charred red capsicum, provolone, and San Marzano tomato sauce on crispy tavern-style crust.',
        price: 1050,
        location: 'Banani, Dhaka',
        images: [IMG_OVERHEAD_BEEF_FEAST, IMG_MEAT_LOVERS],
        status: 'approved',
        prepTime: '22 mins',
        calories: '940 kcal',
        createdAt: '2026-10-12T12:00:00Z',
      },
      {
        id: 'item-truffle-shroom',
        vendorId: 'user-vendor-3',
        vendorName: 'Chattogram Bakehouse',
        vendorPlan: 'premium',
        itemName: 'Truffle & Wild Shroom',
        category: 'Specialty / Gourmet Pizzas',
        description:
          'Roasted button & shiitake mushrooms with thyme over velvety garlic cream, fontina cheese, black truffle oil, and sea-salt blistered crust.',
        price: 1190,
        location: 'Uttara, Dhaka',
        images: [IMG_OVERHEAD_TRUFFLE, IMG_BLANCO],
        status: 'approved',
        prepTime: '20 mins',
        calories: '830 kcal',
        createdAt: '2026-10-14T12:00:00Z',
      },
      {
        id: 'item-classic-napoli',
        vendorId: 'user-vendor-2',
        vendorName: 'Banani Crust Kitchen',
        vendorPlan: 'free',
        itemName: 'Dhaka Classic Cheese',
        category: 'Classic Pizzas',
        description:
          'Slow-simmered crushed plum tomato sauce, triple mozzarella & cheddar blend, parmesan dusting, and fresh oregano baked crisp at 750°F.',
        price: 720,
        location: 'Banani, Dhaka',
        images: [IMG_OVERHEAD_CHEESE, IMG_CHICAGO_CRUST],
        status: 'approved',
        prepTime: '16 mins',
        calories: '760 kcal',
        createdAt: '2026-10-15T12:00:00Z',
      },
      {
        id: 'item-cinnamon-dessert',
        vendorId: 'user-vendor-3',
        vendorName: 'Chattogram Bakehouse',
        vendorPlan: 'premium',
        itemName: 'Sweet Ricotta Cannoli Bites & Craft Soda',
        category: 'Beverages & Desserts',
        description:
          'Warm wood-fired dough puffs drizzled with wildflower honey & whipped vanilla cream paired with chilled sparkling blood orange refresher.',
        price: 450,
        location: 'Gulshan, Dhaka',
        images: [IMG_SIDES_KNOTS, IMG_BLANCO],
        status: 'approved',
        prepTime: '10 mins',
        calories: '490 kcal',
        createdAt: '2026-10-16T12:00:00Z',
      },
      {
        id: 'item-pending-mediterranean',
        vendorId: 'user-vendor-2',
        vendorName: 'Banani Crust Kitchen',
        vendorPlan: 'free',
        itemName: 'Mediterranean Olive & Feta Pie',
        category: 'Vegetarian Pizzas',
        description:
          'Marinated artichokes, creamy feta crumbles, Kalamata olives, and roasted red peppers awaiting admin menu quality review.',
        price: 890,
        location: 'Uttara, Dhaka',
        images: [IMG_OVERHEAD_TUSCANY, IMG_TUSCANY_VEGGIE],
        status: 'pending',
        prepTime: '20 mins',
        calories: '740 kcal',
        createdAt: '2026-11-26T09:30:00Z',
      },
    ];
    await safeInsertMany(
      (docs) => db.menuItems.insertMany(docs),
      (doc) => db.menuItems.insertOne(doc),
      seedMenu
    );
  } else {
    const overheadSeedUpgrades: Array<{ id: string; nextImages: string[] }> = [
      { id: 'item-blanco', nextImages: [IMG_OVERHEAD_BLANCO, IMG_BLANCO] },
      { id: 'item-hot-honey-pepperoni', nextImages: [IMG_OVERHEAD_PEPPERONI, IMG_MEAT_LOVERS] },
      { id: 'item-tuscany-veggie', nextImages: [IMG_OVERHEAD_TUSCANY, IMG_TUSCANY_VEGGIE] },
      { id: 'item-bbq-chicken', nextImages: [IMG_OVERHEAD_BBQ, IMG_BBQ_CHICKEN] },
      { id: 'item-sunday-sausage', nextImages: [IMG_OVERHEAD_BEEF_FEAST, IMG_MEAT_LOVERS] },
      { id: 'item-truffle-shroom', nextImages: [IMG_OVERHEAD_TRUFFLE, IMG_BLANCO] },
      { id: 'item-classic-napoli', nextImages: [IMG_OVERHEAD_CHEESE, IMG_CHICAGO_CRUST] },
    ];
    for (const upgrade of overheadSeedUpgrades) {
      const existing = await db.menuItems.findOne({ id: upgrade.id });
      if (
        existing &&
        existing.images[0]?.startsWith('/src/assets/images/') &&
        existing.images[0] !== upgrade.nextImages[0]
      ) {
        await db.menuItems.updateOne({ id: upgrade.id }, { images: upgrade.nextImages });
      }
    }
  }

  const orderCount = await db.orders.countDocuments();
  if (orderCount === 0) {
    const seedOrders: OrderDoc[] = [
      {
        id: 'ord-1041',
        itemId: 'item-margherita',
        itemName: 'The Margherita',
        itemImage: IMG_HERO_MARGHERITA,
        itemPrice: 790,
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        customerId: 'user-customer-1',
        customerName: 'Akeem Rahman',
        customerEmail: 'customer@pizzahub.bd',
        deliveryDate: '2026-12-01',
        deliveryAddress: 'House 18, Road 5, Dhanmondi, Dhaka 1205',
        message: 'Extra crispy crust please, call on arrival.',
        paymentMethod: 'bkash',
        paymentAccount: '017****1100',
        status: 'pending',
        createdAt: '2026-11-28T17:40:00Z',
      },
      {
        id: 'ord-1038',
        itemId: 'item-hot-honey-pepperoni',
        itemName: 'Hot Honey Beef Pepperoni',
        itemImage: IMG_MEAT_LOVERS,
        itemPrice: 1090,
        vendorId: 'user-vendor-3',
        vendorName: 'Chattogram Bakehouse',
        customerId: 'user-customer-1',
        customerName: 'Akeem Rahman',
        customerEmail: 'customer@pizzahub.bd',
        deliveryDate: '2026-11-25',
        deliveryAddress: 'House 18, Road 5, Dhanmondi, Dhaka 1205',
        message: 'Extra chili flakes on the side.',
        paymentMethod: 'nagad',
        paymentAccount: '018****2200',
        status: 'accepted',
        createdAt: '2026-11-24T19:15:00Z',
      },
      {
        id: 'ord-1032',
        itemId: 'item-blanco',
        itemName: 'The Blanco',
        itemImage: IMG_BLANCO,
        itemPrice: 950,
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        customerId: 'user-customer-1',
        customerName: 'Akeem Rahman',
        customerEmail: 'customer@pizzahub.bd',
        deliveryDate: '2026-11-18',
        deliveryAddress: 'House 18, Road 5, Dhanmondi, Dhaka 1205',
        message: 'Light garlic please.',
        paymentMethod: 'rocket',
        paymentAccount: '019****3300',
        status: 'rejected',
        createdAt: '2026-11-17T13:10:00Z',
      },
    ];
    await safeInsertMany(
      (docs) => db.orders.insertMany(docs),
      (doc) => db.orders.insertOne(doc),
      seedOrders
    );
  }

  const txnCount = await db.transactions.countDocuments();
  if (txnCount === 0) {
    const seedTransactions: TransactionDoc[] = [
      {
        id: 'txn-901',
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        plan: 'premium',
        amount: 1499,
        currency: 'BDT',
        paymentMethod: 'stripe',
        stripeSessionId: 'cs_test_dhaka_a1B2c3D4',
        stripeSubscriptionId: 'sub_test_dhaka_01',
        status: 'succeeded',
        createdAt: '2026-11-01T10:00:00Z',
      },
      {
        id: 'txn-889',
        vendorId: 'user-vendor-3',
        vendorName: 'Chattogram Bakehouse',
        plan: 'premium',
        amount: 1499,
        currency: 'BDT',
        paymentMethod: 'stripe',
        stripeSessionId: 'cs_test_ctg_z9Y8x7W6',
        stripeSubscriptionId: 'sub_test_ctg_02',
        status: 'succeeded',
        createdAt: '2026-10-15T14:22:00Z',
      },
      {
        id: 'txn-874',
        vendorId: 'user-vendor-1',
        vendorName: 'Dhaka Woodfire Co.',
        plan: 'premium',
        amount: 1499,
        currency: 'BDT',
        paymentMethod: 'stripe',
        stripeSessionId: 'cs_test_dhaka_k3L4m5N6',
        stripeSubscriptionId: 'sub_test_dhaka_00',
        status: 'succeeded',
        createdAt: '2026-10-01T09:58:00Z',
      },
    ];
    await safeInsertMany(
      (docs) => db.transactions.insertMany(docs),
      (doc) => db.transactions.insertOne(doc),
      seedTransactions
    );
  }

  const reviewCount = await db.reviews.countDocuments();
  if (reviewCount === 0) {
    const seedReviews: ReviewDoc[] = [
      {
        id: 'rev-1',
        itemId: 'item-margherita',
        userId: 'user-customer-1',
        userName: 'Akeem Rahman',
        rating: 5,
        comment:
          'Perfectly blistered thin crust and fresh mozzarella. Arrived hot in Dhanmondi within 25 minutes.',
        createdAt: '2026-11-20T18:30:00Z',
      },
      {
        id: 'rev-2',
        itemId: 'item-hot-honey-pepperoni',
        userId: 'user-customer-1',
        userName: 'Tasnim Kabir',
        rating: 5,
        comment: 'The sweet heat from the wildflower honey with crispy beef pepperoni is unbeatable!',
        createdAt: '2026-11-22T20:10:00Z',
      },
      {
        id: 'rev-3',
        itemId: 'item-blanco',
        userId: 'user-customer-1',
        userName: 'Zarif Hossain',
        rating: 4,
        comment:
          'Creamy roasted garlic ricotta balance is spot-on. Crisp undercarriage even after delivery.',
        createdAt: '2026-11-19T12:45:00Z',
      },
    ];
    await safeInsertMany(
      (docs) => db.reviews.insertMany(docs),
      (doc) => db.reviews.insertOne(doc),
      seedReviews
    );
  }

  const favCount = await db.favorites.countDocuments();
  if (favCount === 0) {
    await safeInsertOne((doc) => db.favorites.insertOne(doc), {
      userId: 'user-customer-1',
      itemIds: ['item-margherita', 'item-hot-honey-pepperoni'],
    });
  }
}

// Allow running standalone via: npx tsx server/scripts/seed.ts
const isMain = process.argv[1]?.endsWith('seed.ts');
if (isMain) {
  ensureSeedData()
    .then(() => {
      console.log('PizzaHub database seed completed.');
      process.exit(0);
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
