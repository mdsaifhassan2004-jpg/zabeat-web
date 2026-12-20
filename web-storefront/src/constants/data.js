// Complete list of all 28 Indian States and 8 Union Territories (36 total).
export const INDIAN_STATES_AND_UTS = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
];

export const HERO_SCENES = [
  { key: 'biryani', title: 'Royal Chicken', accent: 'Dum Biryani', desc: 'Slow-cooked saffron basmati, tender marinated chicken, aromatic whole spices, and rising handi steam.', img: '/order/assets/biryani.jpg', steam: true, query: 'Biryani', tags: ['Saffron', 'Star Anise', 'Raita'] },
  { key: 'pizza', title: 'Wood-Fired', accent: 'Paneer Tikka Pizza', desc: 'Smoky tandoori paneer, melted mozzarella stretch, blistered sourdough crust, and fresh basil.', img: '/order/assets/pizza.jpg', steam: false, query: 'Pizza', tags: ['Mozzarella', 'Sweet Basil', 'Chili Oil'] },
  { key: 'kebab', title: 'Charcoal Flame', accent: 'Seekh Kebab', desc: 'Juicy hand-skewered spiced kebabs seared over glowing embers with mint chutney and charred onion rings.', img: '/order/assets/kebab.jpg', steam: true, query: 'Kebab', tags: ['Mint Chutney', 'Lemon', 'Charcoal Smoke'] },
  { key: 'momos', title: 'Steamed', accent: 'Himalayan Momos', desc: 'Hand-pleated dumplings bursting with savory filling alongside fiery roasted tomato-chili chutney.', img: '/order/assets/momos.jpg', steam: true, query: 'Momos', tags: ['Chili Chutney', 'Fresh Ginger', 'Hot Steam'] },
  { key: 'dosa', title: 'Golden Crisp', accent: 'Masala Dosa', desc: 'Paper-thin fermented crepe rolled around spiced potato filling with steaming sambar and chutney.', img: '/order/assets/dosa.jpg', steam: true, query: 'Dosa', tags: ['Coconut Chutney', 'Sambar', 'Curry Leaf'] },
  { key: 'fries', title: 'Spiced Golden', accent: 'Masala Fries', desc: 'Double-fried crispy potato batons dusted with tangy peri-masala and creamy dip.', img: '/order/assets/fries.jpg', steam: false, query: 'Fries', tags: ['Peri Spice', 'Fresh Herbs', 'House Dip'] },
  { key: 'cake', title: 'Molten Dark', accent: 'Chocolate Cake', desc: 'Warm decadent chocolate core with glossy ganache drizzle and fine cocoa dusting.', img: '/order/assets/cake.jpg', steam: false, query: 'Cake', tags: ['Belgian Cocoa', 'Ganache', 'Warm Center'] },
  { key: 'icecream', title: 'Artisan', accent: 'Saffron & Choco Scoop', desc: 'Velvety Belgian chocolate and saffron vanilla swirled with golden caramel and pistachio.', img: '/order/assets/icecream.jpg', steam: false, query: 'Ice Cream', tags: ['Caramel', 'Pistachio', 'Cold Cream'] },
  { key: 'coffee', title: 'Iced Velvet', accent: 'Cold Coffee', desc: 'Chilled espresso blended with creamy milk ribbons, floating ice cubes, and cocoa froth.', img: '/order/assets/coffee.jpg', steam: false, ripple: true, query: 'Coffee', tags: ['Espresso', 'Ice Cubes', 'Cocoa Dust'] },
  { key: 'thali', title: 'Grand Royal', accent: 'Indian Thali', desc: 'Complete platter of butter chicken, dal makhani, jeera pulao, garlic naan, raita, and gulab jamun.', img: '/order/assets/thali.jpg', steam: true, query: 'Indian', tags: ['Dal Makhani', 'Garlic Naan', 'Gulab Jamun'] },
];

export const COLLECTIONS = [
  { label: 'Indian Cuisine', tag: 'Heritage Flavours', img: '/order/assets/thali.jpg', q: 'Indian' },
  { label: 'Street Food', tag: 'Bold & Fiery', img: '/order/assets/momos.jpg', q: 'Momos' },
  { label: 'Fast Food', tag: 'Crispy & Loaded', img: '/order/assets/fries.jpg', q: 'Fries' },
  { label: 'South Indian', tag: 'Fresh off the Tawa', img: '/order/assets/dosa.jpg', q: 'Dosa' },
  { label: 'Desserts', tag: 'Sweet Indulgence', img: '/order/assets/cake.jpg', q: 'Dessert' },
  { label: 'Chilled Treats', tag: 'Creamy Scoops', img: '/order/assets/icecream.jpg', q: 'Ice Cream' },
  { label: 'Beverages', tag: 'Iced & Frothy', img: '/order/assets/coffee.jpg', q: 'Coffee' },
  { label: 'Charcoal Grill', tag: 'Smoky & Tender', img: '/order/assets/kebab.jpg', q: 'Kebab' },
  { label: 'International', tag: 'Wood-Fired Classics', img: '/order/assets/pizza.jpg', q: 'Pizza' },
];

export const DISCOVER_SUGGESTIONS = ['Biryani', 'Pizza', 'Kebab', 'Momos', 'Dosa', 'Desserts', 'Coffee'];

export const ORDER_ACTIVE_STATUSES = [
  'pending', 'placed', 'confirmed', 'accepted', 'preparing', 'ready_for_pickup', 'partner_assigned', 'picked_up', 'out_for_delivery',
];

export const PAYMENT_METHOD_LABELS = {
  cod: 'Cash on Delivery',
  upi: 'UPI',
  card: 'Credit / Debit Card',
  online: 'Online Payment',
};

export const ORDER_STEPS = [
  { key: 'placed', label: 'Order Placed' },
  { key: 'accepted', label: 'Accepted by Kitchen' },
  { key: 'preparing', label: 'Preparing Food' },
  { key: 'ready_for_pickup', label: 'Ready for Pickup' },
  { key: 'picked_up', label: 'Picked Up' },
  { key: 'out_for_delivery', label: 'Out for Delivery' },
  { key: 'delivered', label: 'Delivered' },
];
