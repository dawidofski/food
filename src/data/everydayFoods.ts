import { normalizeTokens } from '@/data/foodSearch';

/**
 * What everyday words mean: which food, and how much of it one helping is.
 *
 * The dataset is a US survey with 5,431 names in it, and none of them is just "bread". Left to the search, "bread"
 * found a Cuban loaf, "coffee" a large cappuccino, "pollo" a soup and "leche" a cake, each logged as if it had been
 * asked for. For the words people type most, the right answer is not a better ranking: it is saying what the word
 * means. That is this list, in English and in Spanish because the owner lives and shops in Spain.
 *
 * Two rules keep it honest:
 *  - `food` is the exact name of a dataset food, so every figure still comes from the dataset. A word belongs here
 *    only when that food is nutritionally the thing meant; when nothing in the dataset is, it is left out and the app
 *    asks. The real-dataset test fails if a name stops existing.
 *  - `grams` is THIS APP'S working idea of one helping, used only when no amount was given. It is not a published
 *    portion size, no screen may present it as one, and any amount the person types or taps replaces it.
 */
export type EverydayFood = {
  food: string;
  /** One helping, used for a bare "bread" or "2 eggs". */
  grams: number;
  /** What that helping is, in the words the screens show beside the weight. */
  serving: string;
  /**
   * One of them, when a helping is several. "Almonds" is a handful but "10 almonds" is ten almonds, so any count
   * other than one, and any unit named in this label ("2 slices of ham"), is worked out from this instead.
   */
  each?: { grams: number; label: string };
  /** Lower-case words and phrases, accents optional. */
  names: readonly string[];
};

const e = (food: string, grams: number, serving: string, names: string, each?: [number, string]): EverydayFood => ({
  food, grams, serving, names: names.split('|').map((n) => n.trim()),
  ...(each ? { each: { grams: each[0], label: each[1] } } : {}),
});

export const EVERYDAY_FOODS: readonly EverydayFood[] = Object.freeze([
  // ---- drinks ----
  e('Coffee, brewed', 200, '1 cup', 'coffee|black coffee|filter coffee|cafe|cafe americano|americano|long black'),
  e('Coffee, espresso', 40, '1 small cup', 'espresso|cafe solo|expreso|expresso|solo'),
  e('Coffee, macchiato', 60, '1 small cup', 'cortado|cafe cortado|macchiato'),
  e('Coffee, cafe con leche', 200, '1 cup', 'cafe con leche|coffee with milk|white coffee|milky coffee|coffee and milk'),
  e('Coffee, Latte', 300, '1 mug', 'latte|cafe latte|caffe latte|flat white'),
  e('Coffee, Cappuccino', 200, '1 cup', 'cappuccino|capuchino'),
  e('Tea, hot, leaf, black', 240, '1 mug', 'tea|black tea|te|te negro|cup of tea'),
  e('Tea, hot, leaf, green', 240, '1 mug', 'green tea|te verde'),
  e('Tea, hot, herbal', 240, '1 mug', 'herbal tea|infusion|poleo|poleo menta|peppermint tea|mint tea'),
  e('Tea, hot, chamomile', 240, '1 mug', 'chamomile tea|manzanilla|camomile tea|chamomile'),
  e('Tea, hot, with milk', 240, '1 mug', 'tea with milk|te con leche'),
  e('Hot chocolate / cocoa, NFS', 200, '1 cup', 'hot chocolate|cocoa|chocolate caliente|chocolate a la taza|cola cao|colacao|nesquik'),
  e('Water, NFS', 250, '1 glass', 'water|agua|sparkling water|agua con gas|mineral water|still water|soda water|glass of water|agua mineral'),
  e('Milk, whole', 200, '1 glass', 'whole milk|full fat milk|leche entera'),
  e('Milk, reduced fat (2%)', 200, '1 glass', 'milk|leche|semi skimmed milk|semi-skimmed milk|leche semidesnatada|semidesnatada'),
  e('Milk, fat free (skim)', 200, '1 glass', 'skimmed milk|skim milk|leche desnatada'),
  e('Oat milk', 200, '1 glass', 'oat milk|leche de avena|bebida de avena|oat drink'),
  e('Soy milk, sweetened', 200, '1 glass', 'soy milk|soya milk|leche de soja|bebida de soja'),
  e('Almond milk, NFS', 200, '1 glass', 'almond milk|leche de almendras|leche de almendra|bebida de almendra'),
  e('Orange juice, 100%, NFS', 200, '1 glass', 'orange juice|zumo de naranja|zumo|oj'),
  e('Apple juice, 100%', 200, '1 glass', 'apple juice|zumo de manzana'),
  e('Pineapple juice, 100%', 200, '1 glass', 'pineapple juice|zumo de pina'),
  e('Fruit smoothie, NFS', 250, '1 glass', 'smoothie|fruit smoothie|batido de frutas|batido de fruta'),
  e('Soft drink, cola', 330, '1 can', 'cola|coke|coca cola|coca-cola|cocacola|pepsi|refresco de cola'),
  e('Soft drink, cola, diet', 330, '1 can', 'coke zero|coca cola zero|coca-cola zero|diet coke|zero cola|diet cola|pepsi max|cola zero|coca cola light|coke light|zero coke'),
  e('Soft drink, NFS', 330, '1 can', 'soda|soft drink|refresco|fanta|fizzy drink|sprite|lemon soda'),
  e('Energy Drink', 250, '1 can', 'energy drink|red bull|redbull|bebida energetica'),
  e('Beer', 330, '1 bottle', 'beer|cerveza|lager|birra|botellin|tercio'),
  e('Beer', 200, '1 small glass', 'cana|small beer'),
  e('Beer', 500, '1 pint', 'pint|pinta|jarra de cerveza'),
  e('Beer, nonalcoholic', 330, '1 bottle', 'alcohol free beer|non alcoholic beer|cerveza sin|cerveza sin alcohol|alcohol-free beer|0.0 beer|cerveza 0.0'),
  e('Wine, red', 150, '1 glass', 'red wine|wine|vino|vino tinto|tinto|rioja'),
  e('Wine, white', 150, '1 glass', 'white wine|vino blanco'),
  e('Wine, rose', 150, '1 glass', 'rose wine|rose|vino rosado|rosado'),
  e('Wine, sparkling', 150, '1 glass', 'cava|prosecco|champagne|sparkling wine|champan'),
  e('Wine spritzer', 330, '1 tall glass', 'tinto de verano|wine spritzer|spritzer'),
  e('Sangria, red', 230, '1 glass', 'sangria'),
  e('Hard cider', 330, '1 bottle', 'cider|sidra'),

  // ---- bread, grains, breakfast ----
  e('Bread, white', 30, '1 slice', 'bread|white bread|pan|pan blanco|pan de molde|slice of bread|bread slice|rebanada de pan'),
  e('Bread, French or Vienna', 60, '1 piece', 'baguette|french bread|barra de pan|pan de barra|crusty bread'),
  e('Bread, whole wheat', 36, '1 slice', 'brown bread|wholemeal bread|whole wheat bread|wholewheat bread|whole grain bread|wholegrain bread|pan integral'),
  e('Bread, sour dough', 45, '1 slice', 'sourdough|sourdough bread|pan de masa madre|masa madre'),
  e('Bread, rye', 32, '1 slice', 'rye bread|pan de centeno'),
  e('Bread, white, toasted', 27, '1 slice', 'toast|white toast|tostada|pan tostado|slice of toast|toasted bread'),
  e('Bread, whole wheat, toasted', 33, '1 slice', 'brown toast|wholemeal toast|whole wheat toast|wholegrain toast|tostada integral|pan integral tostado'),
  e('Bread, pita', 57, '1 pita', 'pita|pita bread|pan de pita'),
  e('Tortilla, flour', 45, '1 wrap', 'wrap|flour tortilla|tortilla wrap|tortilla de trigo'),
  e('Bagel', 105, '1 bagel', 'bagel'),
  e('Croissant', 57, '1 croissant', 'croissant|cruasan'),
  e('Rice, white, cooked, no added fat', 158, '1 cup, cooked', 'rice|white rice|arroz|arroz blanco|cooked rice|boiled rice|basmati rice|basmati|jasmine rice|arroz basmati|arroz cocido'),
  e('Rice, brown, cooked, no added fat', 180, '1 helping, cooked', 'brown rice|arroz integral|wholegrain rice'),
  e('Pasta, cooked', 200, '1 plate, cooked', 'pasta|spaghetti|macaroni|macarrones|espaguetis|espagueti|penne|fusilli|tagliatelle|noodles|fideos|cooked pasta|rigatoni|linguine|farfalle|orzo'),
  e('Pasta, whole grain, cooked', 200, '1 plate, cooked', 'whole wheat pasta|wholewheat pasta|pasta integral|wholegrain pasta|brown pasta|whole grain pasta'),
  e('Quinoa, no added fat', 170, '1 helping, cooked', 'quinoa|quinua'),
  e('Oatmeal, NFS', 240, '1 bowl, cooked', 'oatmeal|porridge|gachas|oat porridge|porridge oats'),
  e('Oats, raw', 40, '1 helping, dry', 'oats|avena|rolled oats|copos de avena|overnight oats'),
  e('Cereal, ready-to-eat, NFS', 40, '1 bowl, dry', 'cereal|cereals|cereales|breakfast cereal'),
  e('Cereal, corn flakes, plain', 30, '1 bowl, dry', 'corn flakes|cornflakes|copos de maiz'),
  e('Cereal, granola', 50, '1 bowl, dry', 'granola|muesli|musli'),
  e('Pancakes, plain', 100, '2 medium', 'pancakes|tortitas', [50, '1 medium']),
  e('Pancakes, plain', 50, '1 medium', 'pancake|tortita'),
  e('Rice cake', 9, '1 cake', 'rice cake|tortita de arroz|rice cakes|tortitas de arroz', [9, '1 cake']),
  e('Crackers, NFS', 20, 'a few', 'crackers|cracker|galletas saladas', [3, '1 cracker']),

  // ---- eggs and dairy ----
  e('Egg, whole, boiled or poached', 50, '1 egg', 'egg|boiled egg|huevo|huevo cocido|huevo duro|poached egg|hard boiled egg|hard-boiled egg|soft boiled egg|huevo pasado por agua'),
  e('Egg, whole, boiled or poached', 100, '2 eggs', 'eggs|boiled eggs|huevos|huevos cocidos|poached eggs|huevos duros|hard boiled eggs', [50, '1 egg']),
  e('Egg, whole, fried, NS as to fat', 55, '1 egg', 'fried egg|huevo frito|huevo a la plancha'),
  e('Egg, whole, fried, NS as to fat', 110, '2 eggs', 'fried eggs|huevos fritos', [55, '1 egg']),
  e('Egg omelet or scrambled egg, NS as to fat', 110, '2 eggs', 'scrambled egg|scrambled eggs|huevos revueltos|huevo revuelto|revuelto|omelette|omelet|omelete|tortilla francesa|french omelette', [55, '1 egg']),
  e('Egg omelet or scrambled egg, with potatoes and/or onions, NS as to fat', 150, '1 slice', 'tortilla|tortilla de patatas|tortilla espanola|spanish omelette|spanish tortilla|pincho de tortilla|potato omelette|tortilla de patata'),
  e('Cheese, NFS', 30, '1 portion', 'cheese|queso|manchego|queso manchego|queso curado|queso semicurado|cured cheese|queso tierno|hard cheese'),
  e('Cheese, Cheddar', 30, '1 portion', 'cheddar|cheddar cheese|queso cheddar'),
  e('Cheese, Mozzarella, NFS', 125, '1 ball', 'mozzarella|mozzarella cheese|queso mozzarella'),
  e('Cheese, Feta', 40, '1 portion', 'feta|feta cheese|queso feta'),
  e('Cheese, goat', 30, '1 portion', 'goat cheese|goats cheese|queso de cabra'),
  e('Cheese, Parmesan, hard', 10, '1 sprinkle', 'parmesan|parmesano|parmesan cheese|grated parmesan'),
  e('Cheese, cottage, NFS', 100, 'half a tub', 'cottage cheese|queso cottage|requeson'),
  e('Yogurt, whole milk, plain', 125, '1 pot', 'yogurt|yoghurt|yogur|natural yogurt|plain yogurt|yogur natural|natural yoghurt|plain yoghurt'),
  e('Yogurt, Greek, whole milk, plain', 150, '1 pot', 'greek yogurt|greek yoghurt|yogur griego|plain greek yogurt|greek style yogurt'),
  e('Yogurt, Greek, nonfat milk, plain', 150, '1 pot', 'skyr|0% greek yogurt|low fat greek yogurt|nonfat greek yogurt|fat free greek yogurt|zero fat greek yogurt|yogur skyr|yogur griego 0%'),
  e('Kefir', 200, '1 glass', 'kefir'),
  e('Butter, NFS', 10, '1 knob', 'butter|mantequilla'),
  e('Margarine, NFS', 10, '1 knob', 'margarine|margarina'),

  // ---- meat, fish, protein ----
  e('Chicken breast, NS as to cooking method, skin not eaten', 120, '1 breast', 'chicken|chicken breast|pollo|pechuga|pechuga de pollo|grilled chicken|grilled chicken breast|pollo a la plancha|pechuga a la plancha|cooked chicken'),
  e('Chicken thigh, NS as to cooking method, skin not eaten', 70, '1 thigh', 'chicken thigh|muslo de pollo|contramuslo'),
  e('Chicken, NS as to part, rotisserie, skin not eaten', 150, '1 helping', 'roast chicken|rotisserie chicken|pollo asado'),
  e('Chicken nuggets, NFS', 96, '6 nuggets', 'chicken nuggets|nuggets|nuggets de pollo', [16, '1 nugget']),
  e('Chicken nuggets, NFS', 16, '1 nugget', 'nugget|chicken nugget'),
  e('Turkey, NFS', 60, '2 slices', 'turkey|pavo|turkey breast|pechuga de pavo|turkey slices|fiambre de pavo', [30, '1 slice']),
  e('Beef, steak, NFS', 160, '1 steak', 'steak|beef steak|filete|filete de ternera|bistec|ternera|entrecot|sirloin|solomillo de ternera|chuleton'),
  e('Beef, NFS', 120, '1 helping', 'beef|carne de vaca|carne de res'),
  e('Beef, ground', 125, '1 helping, cooked', 'beef mince|minced beef|mince beef|ground beef|carne picada|mince|carne picada de ternera'),
  e('Pork, NFS', 120, '1 helping', 'pork|cerdo|carne de cerdo'),
  e('Pork, chop, NS as to fat eaten', 120, '1 chop', 'pork chop|chuleta de cerdo|chuleta'),
  e('Pork, tenderloin', 120, '1 helping', 'pork loin|lomo|lomo de cerdo|solomillo de cerdo|pork tenderloin'),
  e('Lamb, chop', 90, '1 chop', 'lamb chop|lamb|cordero|chuleta de cordero|chuletilla'),
  e('Pork bacon, smoked or cured, cooked', 24, '3 slices', 'bacon|panceta|beicon|bacon rashers', [8, '1 slice']),
  e('Ham', 40, '2 thin slices', 'ham|cooked ham|jamon york|jamon cocido|jamon de york|ham slices|sliced ham', [20, '1 thin slice']),
  e('Ham, prosciutto', 40, '1 small plate', 'jamon|jamon serrano|serrano ham|jamon iberico|iberian ham|prosciutto|cured ham|parma ham', [10, '1 thin slice']),
  e('Chorizo', 30, 'a few slices', 'chorizo', [5, '1 slice']),
  e('Salami, NFS', 28, 'a few slices', 'salami|salchichon|fuet|salame', [7, '1 slice']),
  e('Sausage, NFS', 75, '1 sausage', 'sausage|salchicha|longaniza|butifarra|bratwurst|sausages'),
  e('Hot dog, NFS', 57, '1 frankfurter', 'frankfurter|salchicha frankfurt|frankfurt'),
  e('Blood sausage', 50, '1 piece', 'morcilla|black pudding|blood sausage'),
  e('Fish, tuna, canned', 75, '1 small can, drained', 'tuna|atun|canned tuna|tinned tuna|lata de atun|can of tuna|tin of tuna|atun en lata|atun al natural|tuna can|tuna in water'),
  e('Fish, salmon, NFS', 140, '1 fillet', 'salmon|salmon fillet|salmon a la plancha|filete de salmon'),
  e('Fish, salmon, smoked', 50, '1 helping', 'smoked salmon|salmon ahumado'),
  e('Fish, cod, grilled', 140, '1 fillet', 'cod|bacalao|white fish|merluza|hake|pescado blanco|fish|pescado|merluza a la plancha'),
  e('Fish, anchovy', 12, '3 anchovies', 'anchovies|anchovy|anchoas|anchoa', [4, '1 anchovy']),
  e('Fish, mackerel, NFS', 140, '1 fillet', 'mackerel|caballa'),
  e('Shrimp, NFS', 100, '1 helping', 'prawns|prawn|shrimp|gambas|langostinos|gamba|shrimps|gambas a la plancha', [15, '1 prawn']),
  e('Calamari, fried', 135, '1 plate', 'calamares|calamari|fried squid|calamares a la romana|squid rings', [15, '1 piece']),
  e('Octopus', 135, '1 plate', 'octopus|pulpo|pulpo a la gallega'),
  e('Mussels', 135, '1 plate', 'mussels|mejillones|mejillon', [15, '1 mussel']),
  e('Soybean curd', 120, '1 piece', 'tofu'),
  e('Ham croquette', 186, '3 croquettes', 'croquetas|croquettes|croquetas de jamon', [62, '1 croquette']),
  e('Ham croquette', 62, '1 croquette', 'croqueta|croquette|croqueta de jamon'),
  e('Nutritional powder mix, whey based, NFS', 30, '1 scoop', 'whey|whey protein|protein powder|protein shake|protein scoop|proteina|batido de proteinas|batido de proteina|proteina whey|scoop of protein|scoop of whey|protein'),
  e('Nutrition bar (PowerBar)', 60, '1 bar', 'protein bar|barrita de proteina|barrita proteica|barrita de proteinas'),
  e('Cereal or Granola bar, NFS', 30, '1 bar', 'cereal bar|granola bar|barrita|barrita de cereales|muesli bar'),

  // ---- pulses ----
  e('Lentils, NFS', 200, '1 plate, cooked', 'lentils|lentejas|cooked lentils'),
  e('Chickpeas, NFS', 185, '1 plate, cooked', 'chickpeas|garbanzos|chick peas|cooked chickpeas'),
  e('White beans, NFS', 185, '1 plate, cooked', 'white beans|alubias|judias blancas|habichuelas|alubias blancas|fabes'),
  e('Black beans, NFS', 185, '1 helping, cooked', 'black beans|frijoles|alubias negras|judias negras|frijoles negros'),
  e('Kidney beans, NFS', 185, '1 helping, cooked', 'kidney beans|alubias rojas|red beans|beans'),
  e('Baked beans', 200, 'half a can', 'baked beans|beans in tomato sauce'),
  e('Hummus, plain', 50, '1 helping', 'hummus|houmous|humus'),

  // ---- vegetables ----
  e('Tomatoes, raw', 120, '1 medium', 'tomato|tomate|raw tomato'),
  e('Tomatoes, raw', 85, '5 small ones', 'cherry tomatoes|tomates cherry|cherry tomato|tomate cherry', [17, '1 small one']),
  e('Lettuce, raw', 50, '1 helping', 'lettuce|lechuga'),
  e('Lettuce, salad with assorted vegetables including tomatoes and/or carrots, no dressing', 150, '1 bowl, no dressing', 'salad|ensalada|mixed salad|ensalada mixta|green salad|side salad|ensalada verde|garden salad'),
  e('Cucumber, raw', 200, '1 cucumber', 'cucumber|pepino|raw cucumber'),
  e('Carrots, raw', 60, '1 carrot', 'carrot|zanahoria|raw carrot|carrots'),
  e('Onions, raw', 148, '1 onion', 'onion|cebolla|raw onion'),
  e('Garlic, raw', 3, '1 clove', 'garlic|ajo|garlic clove|clove of garlic|diente de ajo'),
  e('Peppers, raw, NFS', 120, '1 pepper', 'pepper|bell pepper|pimiento|red pepper|green pepper|pimiento rojo|pimiento verde|peppers|bell peppers'),
  e('Mushrooms, fresh, cooked, fat added, NS as to fat type', 100, '1 helping, cooked', 'mushrooms|champinones|setas|cooked mushrooms|mushroom|fried mushrooms|champinon', [13, '1 mushroom']),
  e('Broccoli, NS as to form, cooked', 150, '1 helping, cooked', 'broccoli|brocoli|cooked broccoli|steamed broccoli'),
  e('Cauliflower, NS as to form, cooked', 150, '1 helping, cooked', 'cauliflower|coliflor'),
  e('Spinach, raw', 40, '1 helping, raw', 'spinach|raw spinach|baby spinach|espinacas frescas'),
  e('Spinach, fresh, cooked, fat added, NS as to fat type', 150, '1 helping, cooked', 'cooked spinach|espinacas|espinaca'),
  e('Summer squash, yellow or green, NS as to form, cooked', 150, '1 helping, cooked', 'courgette|zucchini|calabacin|cooked courgette|cooked zucchini'),
  e('Eggplant, cooked, fat added', 150, '1 helping, cooked', 'aubergine|eggplant|berenjena'),
  e('Green beans, fresh, cooked, fat added, NS as to fat type', 125, '1 helping, cooked', 'green beans|judias verdes|judia verde'),
  e('Green peas, NS as to form, cooked', 100, '1 helping, cooked', 'peas|green peas|guisantes'),
  e('Corn, NS as to form, cooked', 80, '1 helping, cooked', 'sweetcorn|corn|maiz|sweet corn'),
  e('Asparagus, NS as to form, cooked', 96, '6 spears', 'asparagus|esparragos|esparragos trigueros', [16, '1 spear']),
  e('Kale, raw', 40, '1 helping, raw', 'kale|kale crudo'),
  e('Cabbage, green, raw', 90, '1 helping, raw', 'cabbage|col|repollo'),
  e('Avocado, raw', 150, '1 avocado', 'avocado|aguacate'),
  e('Olives, NFS', 25, '5 olives', 'olives|aceitunas|aceitunas verdes|olivas', [5, '1 olive']),
  e('Potato, boiled, NFS', 170, '1 medium', 'potato|patata|boiled potato|patata cocida|patatas cocidas|patatas|potatoes|boiled potatoes'),
  e('Potato, baked, NFS', 230, '1 small', 'baked potato|jacket potato|patata asada|patatas asadas|roast potatoes|patatas al horno'),
  e('Potato, mashed, NFS', 200, '1 helping', 'mashed potato|mashed potatoes|mash|pure de patata|pure de patatas|pure'),
  e('Potato, french fries, NFS', 120, '1 helping', 'fries|french fries|patatas fritas|papas fritas|patatas bravas|bravas|patatas gajo', [5, '1 piece']),
  e('Potato chips, plain', 30, '1 small bag', 'crisps|potato chips|chips|patatas de bolsa|patatas fritas de bolsa|packet of crisps|bag of crisps|potato crisps|papas', [2, '1 crisp']),
  e('Sweet potato, NFS', 150, '1 medium', 'sweet potato|boniato|batata'),

  // ---- fruit ----
  e('Banana, raw', 126, '1 banana', 'banana|platano'),
  e('Apple, raw', 200, '1 medium', 'apple|manzana'),
  e('Orange, raw', 154, '1 orange', 'orange|naranja'),
  e('Pear, raw', 180, '1 pear', 'pear|pera'),
  e('Peach, raw', 150, '1 peach', 'peach|melocoton|nectarine|nectarina|paraguayo'),
  e('Kiwi fruit, raw', 70, '1 kiwi', 'kiwi|kiwi fruit'),
  e('Strawberries, raw', 150, '1 bowl', 'strawberries|strawberry|fresas|fresa|fresones', [15, '1 strawberry']),
  e('Blueberries, raw', 75, '1 small bowl', 'blueberries|blueberry|arandanos', [1.4, '1 berry']),
  e('Raspberries, raw', 75, '1 small bowl', 'raspberries|raspberry|frambuesas', [2, '1 berry']),
  e('Grapes, raw', 100, '1 bunch', 'grapes|uvas|grape|uva', [7, '1 grape']),
  e('Cherries, raw', 100, '1 bowl', 'cherries|cerezas|cherry|cereza', [7, '1 cherry']),
  e('Watermelon, raw', 218, '1 slice', 'watermelon|sandia'),
  e('Honeydew melon, raw', 150, '1 slice', 'melon|honeydew'),
  e('Pineapple, raw', 120, '1 helping', 'pineapple|pina'),
  e('Mango, raw', 210, '1 mango', 'mango'),
  e('Plum, raw', 75, '1 plum', 'plum|ciruela'),
  e('Tangerine, raw', 90, '1 mandarin', 'mandarin|mandarina|clementine|clementina|tangerine|satsuma'),
  e('Lemon, raw', 65, '1 lemon', 'lemon|limon'),
  e('Fig, raw', 50, '1 fig', 'fig|higo'),
  e('Date', 24, '3 dates', 'dates|datiles', [8, '1 date']),
  e('Date', 8, '1 date', 'date|datil'),
  e('Raisins', 30, '1 handful', 'raisins|pasas|uvas pasas', [0.5, '1 raisin']),

  // ---- nuts, fats, sauces, sweet ----
  e('Nuts, NFS', 30, '1 handful', 'nuts|mixed nuts|frutos secos', [1.5, '1 nut']),
  e('Almonds, NFS', 30, '1 handful', 'almonds|almendras', [1.2, '1 almond']),
  e('Walnuts, excluding honey roasted', 30, '1 handful', 'walnuts|nueces', [5, '1 walnut']),
  e('Peanuts, NFS', 30, '1 handful', 'peanuts|cacahuetes|cacahuete', [1, '1 peanut']),
  e('Cashews, NFS', 30, '1 handful', 'cashews|anacardos|cashew nuts', [1.5, '1 cashew']),
  e('Hazelnuts', 30, '1 handful', 'hazelnuts|avellanas', [1.5, '1 hazelnut']),
  e('Pistachio nuts, NFS', 30, '1 handful', 'pistachios|pistachos|pistachio', [0.5, '1 pistachio']),
  e('Sunflower seeds, NFS', 20, '1 handful, shelled', 'sunflower seeds|pipas|pipas de girasol'),
  e('Chia seeds', 12, '1 tablespoon', 'chia|chia seeds|semillas de chia'),
  e('Peanut butter', 16, '1 tablespoon', 'peanut butter|crema de cacahuete|mantequilla de cacahuete|pb'),
  e('Olive oil', 14, '1 tablespoon', 'olive oil|aceite de oliva|aceite|evoo|aove|oil|extra virgin olive oil|aceite de oliva virgen extra'),
  e('Sunflower oil', 14, '1 tablespoon', 'sunflower oil|aceite de girasol'),
  e('Vinegar', 15, '1 tablespoon', 'vinegar|vinagre'),
  e('Mayonnaise, regular', 14, '1 tablespoon', 'mayo|mayonnaise|mayonesa|mahonesa|alioli|aioli|ali oli'),
  e('Ketchup', 17, '1 tablespoon', 'ketchup|catsup|tomato ketchup'),
  e('Mustard', 5, '1 teaspoon', 'mustard|mostaza'),
  e('Soy sauce', 16, '1 tablespoon', 'soy sauce|salsa de soja'),
  e('Honey', 20, '1 tablespoon', 'honey|miel'),
  e('Jam', 20, '1 tablespoon', 'jam|mermelada|marmalade'),
  e('Sugar, NFS', 4.2, '1 teaspoon', 'sugar|azucar|white sugar'),
  e('Chocolate hazelnut spread', 20, '1 tablespoon', 'nutella|nocilla|chocolate spread|crema de cacao|hazelnut spread'),
  e('Chocolate candy', 25, 'a few squares', 'chocolate|milk chocolate|chocolate con leche|chocolate bar|tableta de chocolate|onza de chocolate', [8, '1 square']),
  e('Dark chocolate candy', 20, '2 squares', 'dark chocolate|chocolate negro|chocolate puro', [10, '1 square']),
  e('Cookie, NFS', 30, '1 medium', 'cookie|biscuit|galleta'),
  e('Cookie, NFS', 60, '2 medium', 'cookies|biscuits|galletas', [30, '1 medium']),
  e('Doughnut, NFS', 75, '1 doughnut', 'donut|doughnut|dona|berlina'),
  e('Churros', 180, '4 churros', 'churros', [45, '1 churro']),
  e('Churros', 45, '1 churro', 'churro'),
  e('Muffin, NFS', 70, '1 small', 'muffin|magdalena'),
  e('Cake, sponge', 65, '1 slice', 'sponge cake|bizcocho|cake|tarta|pastel'),
  e('Ice cream, NFS', 120, '1 scoop', 'ice cream|helado|scoop of ice cream|icecream'),
  e('Pudding, rice', 110, '1 pot', 'rice pudding|arroz con leche'),
  e('Flan', 110, '1 flan', 'flan|creme caramel'),
  e('Popcorn, NFS', 28, '1 small bag', 'popcorn|palomitas'),

  // ---- dishes ----
  e('Pizza, cheese, from restaurant or fast food, NS as to type of crust', 350, 'a whole one-person pizza', 'pizza|cheese pizza|margherita|pizza margherita|pizza margarita|pizza de queso|margherita pizza'),
  e('Hamburger, NFS', 145, '1 burger', 'burger|hamburger|hamburguesa|beef burger'),
  e('Cheeseburger, NFS', 165, '1 burger', 'cheeseburger|hamburguesa con queso|cheese burger'),
  e('Hot dog sandwich, NFS, on white bun', 102, '1 in a bun', 'hot dog|hotdog|perrito caliente|perrito'),
  e('Gyro sandwich', 300, '1 kebab', 'kebab|doner|doner kebab|donner kebab|shawarma|durum|gyros|gyro|kebap'),
  e('Burrito, NFS', 220, '1 burrito', 'burrito'),
  e('Taco, NFS', 105, '1 taco', 'taco'),
  e('Sushi, NFS', 240, '8 pieces', 'sushi', [30, '1 piece']),
  e('Paella, NFS', 300, '1 plate', 'paella|paella mixta|paella valenciana|arroz con pollo paella'),
  e('Paella with seafood', 300, '1 plate', 'seafood paella|paella de marisco'),
  e('Lasagna with meat', 230, '1 piece', 'lasagne|lasagna|lasana'),
  e('Ham sandwich on white', 115, '1 sandwich', 'ham sandwich|sandwich de jamon|bocadillo de jamon|jamon sandwich'),
  e('Ham sandwich on white, with cheese', 135, '1 sandwich', 'ham and cheese sandwich|sandwich mixto|mixto|ham cheese sandwich|ham and cheese toastie|bikini'),
  e('Cheese sandwich, NFS', 102, '1 sandwich', 'cheese sandwich|sandwich de queso|bocadillo de queso'),
  e('Grilled cheese sandwich, NFS', 116, '1 sandwich', 'cheese toastie|grilled cheese|grilled cheese sandwich'),
  e('Chicken fillet sandwich, NFS', 140, '1 sandwich', 'chicken sandwich|sandwich de pollo|bocadillo de pollo|chicken burger|hamburguesa de pollo'),
  e('Tuna salad sandwich on white', 180, '1 sandwich', 'tuna sandwich|sandwich de atun|bocadillo de atun'),
  e('Meatballs, NS as to type of meat, with sauce', 172, '4 meatballs in sauce', 'meatballs|albondigas|albondigas en salsa', [43, '1 meatball']),
  e('Sandwich, NFS', 115, '1 sandwich', 'sandwich|bocadillo|bocata|sanduche'),
  e('Soup, gazpacho', 250, '1 bowl', 'gazpacho'),
  e('Soup, NFS', 250, '1 bowl', 'soup|sopa'),
  e('Soup, vegetable', 250, '1 bowl', 'vegetable soup|sopa de verduras|crema de verduras|pure de verduras'),
  e('Soup, lentil', 255, '1 bowl', 'lentil soup|sopa de lentejas'),
  e('Soup, chicken noodle', 250, '1 bowl', 'chicken soup|sopa de pollo|sopa de fideos|chicken noodle soup'),
  e('Ratatouille', 215, '1 helping', 'ratatouille|pisto'),
  e('Guacamole, NFS', 50, '1 helping', 'guacamole'),
]);

/** Words in front of a food that say nothing about which food it is. */
const LEADING = new Set(['some', 'the', 'my', 'a', 'an', 'el', 'la', 'lo', 'los', 'las', 'unos', 'unas', 'un', 'una', 'plain', 'fresh']);

/**
 * The spelling an everyday name is stored and looked up under.
 *
 * Beyond what the search does to English plurals, this takes the "-es" off a Spanish one ("jamones", "yogures",
 * "limones"), which the English rule leaves half done. It is only ever compared with other keys made here, so an
 * English word it shortens oddly is shortened the same way on both sides.
 */
export function everydayKey(text: string): string {
  const toks = normalizeTokens(text).map((t) => (t.length > 4 && /[lnrdj]e$/.test(t) ? t.slice(0, -1) : t));
  while (toks.length > 1 && LEADING.has(toks[0]!)) toks.shift();
  return toks.join(' ');
}

/**
 * Names whose plural means a different helping ("cookies" is two, "cookie" is one) are looked up as typed first;
 * everything else falls through to the plural-blind key.
 */
const typedKey = (text: string): string =>
  text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9%.]+/g, ' ').trim();

const BY_TYPED = new Map<string, EverydayFood>();
const BY_KEY = new Map<string, EverydayFood>();
for (const food of EVERYDAY_FOODS) {
  for (const name of food.names) {
    if (!BY_TYPED.has(typedKey(name))) BY_TYPED.set(typedKey(name), food);
    if (!BY_KEY.has(everydayKey(name))) BY_KEY.set(everydayKey(name), food);
  }
}

/** The everyday meaning of exactly these words, or undefined. Never a partial match: "bread pudding" is not bread. */
export function everydayFood(query: string): EverydayFood | undefined {
  return BY_TYPED.get(typedKey(query)) ?? BY_KEY.get(everydayKey(query));
}

/** Everyday foods with a name that starts with, or has a word starting with, what has been typed so far. */
export function everydaySuggestions(typed: string, limit: number): { food: EverydayFood; name: string }[] {
  const q = typedKey(typed);
  if (q === '' || limit <= 0) return [];
  const starts: { food: EverydayFood; name: string }[] = [];
  const inside: { food: EverydayFood; name: string }[] = [];
  for (const food of EVERYDAY_FOODS) {
    const exact = food.names.find((n) => typedKey(n) === q);
    const first = exact ?? food.names.find((n) => typedKey(n).startsWith(q));
    if (first !== undefined) {
      if (exact !== undefined) starts.unshift({ food, name: first });
      else starts.push({ food, name: first });
      continue;
    }
    const word = food.names.find((n) => ` ${typedKey(n)}`.includes(` ${q}`));
    if (word !== undefined) inside.push({ food, name: word });
  }
  return [...starts, ...inside].slice(0, limit);
}

const SHORT = new Map<string, string>();
for (const f of EVERYDAY_FOODS) if (!SHORT.has(f.food) && f.names[0] !== undefined) SHORT.set(f.food, f.names[0]);

/** The everyday word for a dataset food ("Bread, white" is "bread"), or undefined. Typing it gives that food back. */
export function everydayName(datasetName: string): string | undefined {
  return SHORT.get(datasetName);
}
