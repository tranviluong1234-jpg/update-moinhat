
import { Customer, InventoryItem, Order } from '../types/app';

export interface DynamicCategory {
  id: string;
  name: string;
  keywords: string[];
  isDefault?: boolean;
}

export interface ClassificationConfig {
  customerGroups: DynamicCategory[];
  inventoryTypes: DynamicCategory[];
}

const make = (
  id: string,
  name: string,
  keywords: string[] = []
): DynamicCategory => ({
  id,
  name,
  keywords,
  isDefault: true,
});

export const DEFAULT_CLASSIFICATION_CONFIG: ClassificationConfig = {
  customerGroups: [
    make('cus-wholesale', 'Khách sỉ / Xưởng', [
      'xưởng', 'công ty', 'tnhh', 'nhà máy', 'đơn lớn',
    ]),
    make('cus-retail', 'Khách lẻ', ['khách lẻ', 'mua lẻ']),
    make('cus-owner', 'Chủ máy / Thanh lý', [
      'thanh lý', 'bán máy', 'sang xưởng',
    ]),
    make('cus-workshop', 'Gia công / May', [
      'gia công', 'chuyền', 'may mũi', 'dĩ an', 'bình dương',
    ]),
    make('cus-debt', 'Công nợ / Cọc', [
      'còn nợ', 'thiếu', 'trả góp', 'cọc',
    ]),
    make('cus-other', 'Khác'),
  ],

  inventoryTypes: [
    make('inv-cutter', 'Máy chặt', [
      'máy chặt', 'máy chặt atom', 'chặt 1 mét 2', 'chặt 1 mét 6',
    ]),
    make('inv-sewing', 'Máy may', [
      'máy may', 'máy 1 kim', 'máy trụ',
    ]),
    make('inv-toe', 'Máy gò mũi', [
      'máy gò mũi', 'gò mũi',
    ]),
    make('inv-printer', 'Máy in', ['máy in']),
    make('inv-sole', 'Máy ép đế', [
      'máy ép đế', 'ép đế',
    ]),
    make('inv-other', 'Khác'),
  ],
};

export const CLASSIFICATION_STORAGE_KEY = 'vl_classification_config';

/**
 * Chuẩn hóa nội dung để so sánh và nhận diện danh mục.
 */
export function normalizeCategoryText(value: unknown): string {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/gi, 'd')
    .toLocaleLowerCase('vi-VN')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Kiểm tra bản ghi có được phân loại thủ công hay không.
 *
 * Không yêu cầu thêm categoryManual vào interface gốc.
 * Chỉ coi giá trị true là phân loại thủ công.
 */
function isManuallyCategorized(value: object): boolean {
  if (!('categoryManual' in value)) {
    return false;
  }

  return (
    (value as { categoryManual?: unknown }).categoryManual === true
  );
}

/**
 * Tải cấu hình phân loại từ localStorage.
 */
export function loadClassificationConfig(): ClassificationConfig {
  try {
    const raw = localStorage.getItem(CLASSIFICATION_STORAGE_KEY);

    if (!raw) {
      return DEFAULT_CLASSIFICATION_CONFIG;
    }

    const parsed = JSON.parse(raw) as Partial<ClassificationConfig>;

    return {
      customerGroups: normalizeDefinitions(
        parsed.customerGroups,
        DEFAULT_CLASSIFICATION_CONFIG.customerGroups
      ),

      inventoryTypes: normalizeDefinitions(
        parsed.inventoryTypes,
        DEFAULT_CLASSIFICATION_CONFIG.inventoryTypes
      ),
    };
  } catch {
    return DEFAULT_CLASSIFICATION_CONFIG;
  }
}

/**
 * Chuẩn hóa danh sách danh mục.
 */
function normalizeDefinitions(
  input: unknown,
  fallback: DynamicCategory[]
): DynamicCategory[] {
  if (!Array.isArray(input)) {
    return fallback;
  }

  const result: DynamicCategory[] = [];
  const seen = new Set<string>();
  const entries: unknown[] = input;

  for (const entry of entries) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      Array.isArray(entry)
    ) {
      continue;
    }

    const raw = entry as Record<string, unknown>;

    if (typeof raw.name !== 'string') {
      continue;
    }

    const name = raw.name.trim();
    const key = normalizeCategoryText(name);

    if (!name || seen.has(key)) {
      continue;
    }

    seen.add(key);

    const keywords = Array.isArray(raw.keywords)
      ? raw.keywords
          .map((keyword: unknown) => String(keyword).trim())
          .filter((keyword: string) => Boolean(keyword))
      : [];

    result.push({
      id: String(
        raw.id || `cat-${key.replace(/[^a-z0-9]+/g, '-')}`
      ),
      name,
      keywords,
      isDefault: Boolean(raw.isDefault),
    });
  }

  return result.length ? result : fallback;
}

/**
 * Lưu cấu hình phân loại.
 */
export function saveClassificationConfig(
  config: ClassificationConfig
): void {
  try {
    localStorage.setItem(
      CLASSIFICATION_STORAGE_KEY,
      JSON.stringify(config)
    );
  } catch {
    // Bỏ qua lỗi quota hoặc chế độ lưu trữ riêng tư.
  }
}

/**
 * Tự động nhận diện danh mục từ nội dung.
 */
export function inferCategory(
  text: string,
  definitions: DynamicCategory[],
  fallback = 'Khác'
): string {
  const haystack = normalizeCategoryText(text);

  for (const category of definitions) {
    if (
      normalizeCategoryText(category.name) ===
      normalizeCategoryText(fallback)
    ) {
      continue;
    }

    const terms = [
      category.name,
      ...category.keywords,
    ]
      .map(normalizeCategoryText)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);

    if (terms.some(term => haystack.includes(term))) {
      return category.name;
    }
  }

  return fallback;
}

/**
 * Tự động phân loại khách hàng dựa trên thông tin
 * khách hàng và các đơn hàng liên quan.
 */
export function inferCustomerCategory(
  customer: Customer,
  orders: Order[],
  definitions: DynamicCategory[]
): string {
  const related = orders.filter(
    o =>
      (customer.phone && o.phone === customer.phone) ||
      normalizeCategoryText(o.customerName) ===
        normalizeCategoryText(customer.name)
  );

  const text = [
    customer.name,
    customer.address,
    customer.lastProduct,

    (customer as Customer & {
      company?: string;
      notes?: string;
    }).company,

    (customer as Customer & {
      notes?: string;
    }).notes,

    customer.totalDebt > 0 ? 'còn nợ' : '',

    ...related.flatMap(o => [
      o.productName,
      o.notes,
      o.address,
      o.remainingAmount > 0 ? 'còn nợ' : '',
      o.depositAmount > 0 ? 'cọc' : '',
    ]),
  ]
    .filter(Boolean)
    .join(' ');

  return inferCategory(text, definitions);
}

/**
 * Tự động phân loại thiết bị và hàng tồn kho.
 */
export function inferInventoryCategory(
  item: Pick<InventoryItem, 'name' | 'condition' | 'warranty'>,
  definitions: DynamicCategory[]
): string {
  return inferCategory(
    [item.name, item.condition, item.warranty]
      .filter(Boolean)
      .join(' '),
    definitions
  );
}

/**
 * Phân loại lại khách hàng.
 * Không ghi đè danh mục đã được người dùng chọn thủ công.
 */
export function rerunCustomerCategorization(
  customers: Customer[],
  orders: Order[],
  definitions: DynamicCategory[]
): Customer[] {
  return customers.map(customer =>
    isManuallyCategorized(customer)
      ? customer
      : {
          ...customer,
          category: inferCustomerCategory(
            customer,
            orders,
            definitions
          ),
        }
  );
}

/**
 * Phân loại lại hàng tồn kho.
 * Không ghi đè danh mục đã được người dùng chọn thủ công.
 */
export function rerunInventoryCategorization(
  items: InventoryItem[],
  definitions: DynamicCategory[]
): InventoryItem[] {
  return items.map(item =>
    isManuallyCategorized(item)
      ? item
      : {
          ...item,
          category: inferInventoryCategory(
            item,
            definitions
          ),
        }
  );
}
