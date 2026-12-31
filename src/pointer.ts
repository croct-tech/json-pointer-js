import type {JsonConvertible} from '@croct/json';

const missing = Symbol('missing');
const integer = /^\d+$/;
const invalidEscape = /~(?![0-1])/;
const cachedString = Symbol('cachedString');

/**
 * A value that can be converted to a JSON pointer.
 */
export type JsonPointerLike = JsonPointer | number | string | JsonPointerSegments;

/**
 * A JSON pointer segment.
 */
export type JsonPointerSegment = string | number;

/**
 * A list of JSON pointer segments.
 */
export type JsonPointerSegments = JsonPointerSegment[];

/**
 * A record or array representing the root of a structure.
 */
export type RootStructure = Record<string | number | symbol, any> | any[];

export type RootValue = any;

/**
 * A union of all possible values in a structure.
 */
export type ReferencedValue<T> = NestedValue<T>;

/**
 * A union of all possible values in a structure, excluding the given type.
 */
type NestedValue<T, U = never> = T | (
    T extends object
        ? T extends U
            ? NestedValue<Diff<T, U>, U>
            : T extends Array<infer I> | ReadonlyMap<unknown, infer I>
                ? NestedValue<I, U | T>
                : NestedValue<T[keyof T], U | T>
        : never
    );

type Diff<T extends object, M> = M extends infer U
    ? T extends U
        ? Exclude<keyof T, keyof U> extends never
            ? never
            : Pick<T, Exclude<keyof T, keyof U>>
        : never
    : never;

/**
 * An error indicating a problem related to JSON pointer operations.
 */
export class JsonPointerError extends Error {
    public constructor(message: string) {
        super(message);

        Object.setPrototypeOf(this, JsonPointerError.prototype);
    }
}

/**
 * An error indicating a problem related to malformed JSON pointers.
 */
export class InvalidSyntaxError extends JsonPointerError {
    public constructor(message: string) {
        super(message);

        Object.setPrototypeOf(this, InvalidSyntaxError.prototype);
    }
}

/**
 * An error indicating an invalid reference for a given structure.
 */
export class InvalidReferenceError extends JsonPointerError {
    public constructor(message: string) {
        super(message);

        Object.setPrototypeOf(this, InvalidReferenceError.prototype);
    }
}

/**
 * A key-value pair representing a JSON pointer segment and its value.
 */
export type Entry<T> = [JsonPointerSegment | null, T];

/**
 * An RFC 6901-compliant JSON pointer.
 *
 * @see https://tools.ietf.org/html/rfc6901
 */
export class JsonPointer implements JsonConvertible {
    /**
     * A singleton representing the root pointer.
     */
    private static readonly ROOT_SINGLETON = new JsonPointer([]);

    /**
     * The list of segments that form the pointer.
     */
    private readonly segments: JsonPointerSegments;

    private declare readonly [cachedString]?: string;

    /**
     * Initializes a new pointer from a list of segments.
     *
     * @param segments A list of segments.
     */
    private constructor(segments: JsonPointerSegments) {
        this.segments = segments;
    }

    /**
     * Returns a pointer referencing the root of the JSON object.
     *
     * Root pointers cannot be used to modify values.
     *
     * @returns A pointer referencing the root of the JSON object.
     */
    public static root(): JsonPointer {
        return JsonPointer.ROOT_SINGLETON;
    }

    /**
     * Creates a pointer from any valid pointer-like value.
     *
     * The return is as follows:
     *
     * - Pointers are returned as given
     * - Numbers are used as single segments
     * - Arrays are assumed to be unescaped segments
     * - Strings are delegated to `JsonPointer.parse` and the result is returned
     *
     * @param path A pointer-like value.
     *
     * @returns The normalized pointer for the given value.
     *
     * @see JsonPointer.parse
     */
    public static from(path: JsonPointerLike): JsonPointer {
        if (path instanceof JsonPointer) {
            return path;
        }

        if (Array.isArray(path)) {
            return new JsonPointer(path.map(JsonPointer.normalizeSegment));
        }

        if (typeof path === 'number') {
            return JsonPointer.fromSegments([path]);
        }

        return JsonPointer.parse(path);
    }

    /**
     * Creates a pointer from a list of unescaped segments.
     *
     * Numeric segments must be safe non-negative integers.
     *
     * @param {JsonPointerSegments} segments A list of unescaped segments.
     *
     * @returns {JsonPointer} The pointer to the value at the path specified by the segments.
     *
     * @throws {InvalidSyntaxError} If the segments are not valid.
     */
    private static fromSegments(segments: JsonPointerSegment[]): JsonPointer {
        for (const segment of segments) {
            JsonPointer.validateSegment(segment);
        }

        return new JsonPointer(segments);
    }

    /**
     * Parses a string into a pointer. The string is split on slashes and
     * segments composed solely of numbers are parsed as integers.
     *
     * @param {string} path The string representation of a pointer.
     *
     * @returns {JsonPointer} The pointer to the value at the specified path.
     *
     * @throws {InvalidSyntaxError} If the path is not a valid JSON Pointer.
     */
    public static parse(path: string): JsonPointer {
        if (path.length === 0) {
            return JsonPointer.root();
        }

        if (path.includes('~') && invalidEscape.test(path)) {
            throw new InvalidSyntaxError(`Invalid escape sequence in "${path}".`);
        }

        if (path.charAt(0) !== '/') {
            throw new InvalidSyntaxError(
                `A non-root pointer must start with a slash, actual "${path}".`,
            );
        }

        const segments: JsonPointerSegments = path.substring(1).split('/');

        for (let i = 0; i < segments.length; i++) {
            const segment = segments[i] as string;

            segments[i] = segment.includes('~')
                ? JsonPointer.unescapeSegment(segment)
                : JsonPointer.parseSegment(segment);
        }

        return new JsonPointer(segments);
    }

    /**
     * Checks whether the pointer references an array element.
     *
     * @returns {boolean} Whether the pointer references an array index.
     */
    public isIndex(): boolean {
        return typeof this.segments[this.segments.length - 1] === 'number';
    }

    /**
     * Returns the depth of the pointer.
     *
     * The depth of a pointer is the number nesting from the root it contains.
     *
     * @example
     * // returns 2
     * JsonPointer.from('/foo/bar').depth()
     *
     * @returns {number} The depth of the pointer.
     */
    public getDepth(): number {
        return this.segments.length;
    }

    /**
     * Returns if the pointer is the root pointer.
     *
     * @returns {boolean}
     */
    public isRoot(): boolean {
        return this.segments.length === 0;
    }

    /**
     * Returns a pointer to the parent of the current pointer.
     *
     * @returns {JsonPointer} The parent pointer.
     */
    public getParent(): JsonPointer {
        if (this.segments.length === 0) {
            throw new JsonPointerError('Cannot get parent of root pointer.');
        }

        return new JsonPointer(this.segments.slice(0, -1));
    }

    /**
     * Returns the segments of the pointer.
     *
     * @returns {JsonPointerSegments} The segments of the pointer.
     */
    public getSegments(): JsonPointerSegments {
        return [...this.segments];
    }

    /**
     * Returns a pointer truncated to the given depth.
     *
     * @param depth The depth of the pointer, where 0 represents the root
     */
    public truncatedAt(depth: number): JsonPointer {
        if (depth === 0) {
            return JsonPointer.root();
        }

        if (depth < 0 || depth > this.segments.length) {
            throw new JsonPointerError(`Depth ${depth} is out of bounds.`);
        }

        return new JsonPointer(this.segments.slice(0, depth));
    }

    /**
     * Joins this pointer with another one and returns the result.
     *
     * The segments of the second pointer are appended to the segments of the first.
     *
     * These are equivalent:
     *
     * ```js
     * JsonPointer.from(['foo', 'bar']).joinedWith(JsonPointer.from(['baz']))
     * JsonPointer.from(['foo', 'bar', 'baz'])
     * ```
     *
     * @param {JsonPointer} other The pointer to append to this one.
     *
     * @returns {JsonPointer} A pointer with the segments of this and the other pointer joined.
     */
    public joinedWith(other: JsonPointerLike): JsonPointer {
        const normalizedPointer = JsonPointer.from(other);

        if (normalizedPointer.isRoot()) {
            return this;
        }

        return JsonPointer.fromSegments(this.segments.concat(normalizedPointer.segments));
    }

    /**
     * Returns the value at the referenced location.
     *
     * @param {RootValue} value The value to read from.
     *
     * @returns {ReferencedValue} The value at the referenced location.
     *
     * @throws {InvalidReferenceError} If a numeric segment references a non-array value.
     * @throws {InvalidReferenceError} If a string segment references an array value.
     * @throws {InvalidReferenceError} If there is no value at any level of the pointer.
     */
    public get<T extends RootValue>(value: T): ReferencedValue<T> {
        return this.read(value, this.segments.length, true);
    }

    private read(root: RootValue, depth: number, strict: boolean): RootValue {
        let current = root;

        for (let i = 0; i < depth; i++) {
            current = this.readSegment(current, i, strict);

            if (current === missing) {
                break;
            }
        }

        return current;
    }

    /**
     * Checks whether the value at the referenced location exists.
     *
     * This method gracefully handles missing values by returning `false`.
     *
     * @param {RootValue} root The value to check if the reference exists in.
     *
     * @returns {boolean} Returns `true` if the value exists, `false` otherwise.
     */
    public has(root: RootValue): boolean {
        try {
            return this.read(root, this.segments.length, false) !== missing;
        } catch {
            return false;
        }
    }

    /**
     * Sets the value at the referenced location.
     *
     * @param {RootValue} root The value to write to.
     * @param {unknown} value The value to set at the referenced location.
     *
     * @throws {InvalidReferenceError} If the pointer references the root of the structure.
     * @throws {InvalidReferenceError} If a numeric segment references a non-array value.
     * @throws {InvalidReferenceError} If a string segment references an array value.
     * @throws {InvalidReferenceError} If there is no value at any level of the pointer.
     * @throws {InvalidReferenceError} If setting the value to an array would cause it to become
     * sparse.
     */
    public set<T extends RootValue>(root: T, value: unknown): void {
        if (this.isRoot()) {
            throw new JsonPointerError('Cannot set root value.');
        }

        const target = this.read(root, this.segments.length - 1, true);

        if (typeof target !== 'object' || target === null) {
            throw new JsonPointerError(`Cannot set value at "${this.getParent()}".`);
        }

        const parent: RootStructure = target;

        const segmentIndex = this.segments.length - 1;
        const segment = this.segments[segmentIndex];

        if (typeof segment === 'number' || segment === '-') {
            if (!Array.isArray(parent)) {
                throw new Error(`Expected array at "${this.getParent()}", got object.`);
            }

            if (segment === '-') {
                parent.push(value);

                return;
            }

            if (segment > parent.length) {
                throw new InvalidReferenceError(
                    `Index ${segment} is out of bounds at "${this.getParent()}".`,
                );
            }

            parent[segment] = value;

            return;
        }

        if (Array.isArray(parent)) {
            throw new Error(`Expected an object at "${this.getParent()}", got an array.`);
        }

        if (parent instanceof Map) {
            parent.set(segment, value);

            return;
        }

        parent[segment] = value;
    }

    /**
     * Unsets the value at the referenced location and returns the unset value.
     *
     * If the given location does not exist, the method returns `undefined`, meaning the call
     * is a no-op. Pointers referencing array elements remove the element while keeping
     * the array dense.
     *
     * @param {RootValue} root The value to write to.
     *
     * @returns {ReferencedValue|undefined} The unset value, or `undefined` if the referenced location
     * does not exist.
     *
     * @throws {InvalidReferenceError} If the pointer references the root of the root.
     */
    public unset<T extends RootValue>(root: T): ReferencedValue<T> | undefined {
        if (this.isRoot()) {
            throw new InvalidReferenceError('Cannot unset the root value.');
        }

        let target: ReferencedValue<T>;

        try {
            target = this.read(root, this.segments.length - 1, false);
        } catch {
            return undefined;
        }

        if (typeof target !== 'object' || target === null) {
            return undefined;
        }

        const parent: RootStructure = target;

        const segmentIndex = this.segments.length - 1;
        const segment = this.segments[segmentIndex];

        if (typeof segment === 'number') {
            if (!Array.isArray(parent) || segment >= parent.length) {
                return undefined;
            }

            const value = parent[segment];

            parent.splice(segment, 1);

            return value;
        }

        if (parent instanceof Map) {
            const value = parent.get(segment);

            parent.delete(segment);

            return value;
        }

        if (Array.isArray(parent) || !(segment in parent)) {
            return undefined;
        }

        const value = parent[segment];

        delete parent[segment];

        return value;
    }

    /**
     * Returns an iterator over the stack of values that the pointer references.
     *
     * @param {RootValue} root The value to traverse.
     *
     * @returns {Iterator<Entry<ReferencedValue<T>>} An iterator over the stack of values that the
     * pointer references.
     *
     * @throws {InvalidReferenceError} If a numeric segment references a non-array value.
     * @throws {InvalidReferenceError} If a string segment references an array value.
     * @throws {InvalidReferenceError} If there is no value at any level of the pointer.
     */
    public* traverse<T extends RootValue>(root: T): Iterator<Entry<ReferencedValue<T>>> {
        let current: ReferencedValue<T> = root;

        yield [null, current];

        for (let i = 0; i < this.segments.length; i++) {
            current = this.readSegment(current, i, true);

            yield [this.segments[i], current];
        }
    }

    private readSegment(current: RootValue, i: number, strict: boolean): RootValue {
        const segment = this.segments[i];

        if (typeof current !== 'object' || current === null) {
            if (strict) {
                throw new InvalidReferenceError(`Cannot read value at "${this.truncatedAt(i)}".`);
            }
        } else if (Array.isArray(current)) {
            if (typeof segment === 'number' && segment < current.length) {
                return current[segment];
            }

            if (strict) {
                if (typeof segment !== 'number' && segment !== '-') {
                    throw new InvalidReferenceError(
                        `Expected an object at "${this.truncatedAt(i)}", got an array.`,
                    );
                }

                const index = segment === '-' ? current.length : segment;

                throw new InvalidReferenceError(
                    `Index ${index} is out of bounds at "${this.truncatedAt(i)}".`,
                );
            }
        } else if (typeof segment === 'number') {
            if (strict) {
                throw new InvalidReferenceError(
                    `Expected array at "${this.truncatedAt(i)}", got object.`,
                );
            }
        } else {
            if (current instanceof Map) {
                // A present entry may contain undefined, and map methods are not entries.
                if (current.has(segment)) {
                    return current.get(segment);
                }
            } else if (segment in current) {
                return current[segment];
            }

            if (strict) {
                throw new InvalidReferenceError(
                    `Property "${segment}" does not exist at "${this.truncatedAt(i)}".`,
                );
            }
        }

        return missing;
    }

    /**
     * Checks whether the pointer is logically equivalent to another pointer.
     *
     * @param {any} other The pointer to check for equality.
     *
     * @returns {boolean} `true` if the pointers are logically equal, `false` otherwise.
     */
    public equals(other: unknown): other is JsonPointer {
        if (this === other) {
            return true;
        }

        if (!(other instanceof JsonPointer)) {
            return false;
        }

        if (this.segments.length !== other.segments.length) {
            return false;
        }

        for (let i = 0; i < this.segments.length; i++) {
            if (this.segments[i] !== other.segments[i]) {
                return false;
            }
        }

        return true;
    }

    /**
     * Returns the string representation of the pointer.
     *
     * @returns {string} The string representation of the pointer
     */
    public toJSON(): string {
        return this.toString();
    }

    /**
     * Returns the string representation of the pointer.
     *
     * @returns {string} The string representation of the pointer
     */
    public toString(): string {
        if (this.isRoot()) {
            return '';
        }

        if (this[cachedString] !== undefined) {
            return this[cachedString];
        }

        const result = `/${this.segments
            .map(JsonPointer.escapeSegment)
            .join('/')}`;

        Reflect.defineProperty(this, cachedString, {value: result});

        return result;
    }

    private static normalizeSegment(this: void, segment: JsonPointerSegment): JsonPointerSegment {
        const value = typeof segment === 'number' ? segment : JsonPointer.parseSegment(segment);

        JsonPointer.validateSegment(value);

        // Array inputs historically normalize negative zero to zero.
        return value === 0 ? 0 : value;
    }

    private static validateSegment(value: JsonPointerSegment): void {
        if (typeof value === 'number' && (value < 0 || !Number.isSafeInteger(value))) {
            throw new InvalidSyntaxError(`Invalid integer segment "${value}".`);
        }
    }

    private static parseSegment(segment: string): JsonPointerSegment {
        return integer.test(segment) ? Number.parseInt(segment, 10) : segment;
    }

    private static unescapeSegment(segment: string): string {
        /*
         * First transform any occurrence of the sequence '~1' to '/', and then
         * transform any occurrence of the sequence '~0' to '~', avoiding
         * the error of turning '~01' first into '~1' and then into '/',
         * which would be incorrect (the string '~01' correctly becomes '~1'
         * after transformation).
         */
        return segment.replace(/~1/g, '/')
            .replace(/~0/g, '~');
    }

    /**
     * Converts a segment to its normalized form.
     *
     * @param segment The escaped segment to convert into its normalized form.
     */
    private static escapeSegment(this: void, segment: JsonPointerSegment): string {
        if (typeof segment === 'number') {
            return `${segment}`;
        }

        if (!segment.includes('~') && !segment.includes('/')) {
            return segment;
        }

        /**
         * First transform any occurrence of '~' to '~0', and then transform any
         * occurrence of '/' to '~1' to avoid the error of turning '/' first into
         * '~1' and then into '~01', which would be incorrect (the string '/'
         * correctly becomes '~1' after transformation)
         */
        return segment.replace(/~/g, '~0')
            .replace(/\//g, '~1');
    }
}
