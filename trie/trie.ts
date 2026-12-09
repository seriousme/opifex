/**
 * @module trie
 * @description A Trie data structure implementation that supports wildcard matching
 * @template T The type of values stored in the trie
 */
export type Parts = string[];

/**
 * Trie class for storing and matching hierarchical key-value pairs with wildcard support
 * @template T The type of values stored in the trie
 */
export class Trie<T> {
  #value: Array<T>;
  #children: Map<string, Trie<T>>;
  private separator = "/";
  private wildcardOne = "+";
  private wildcardSubtree = "#";
  private reservedPrefix = "$";
  private looseCompare: boolean;

  /**
   * Creates a new Trie instance
   * @param looseCompare Whether to use loose comparison for object values
   */
  constructor(looseCompare = false) {
    this.#value = [];
    this.#children = new Map();
    this.looseCompare = looseCompare;
  }

  /**
   * Matches a child node with the given key parts
   * @param child The child node key to match
   * @param parts Remaining parts of the key to match
   * @returns Array of matched values
   */
  matchChild(child: string, parts: Parts): Array<T> {
    const childNode = this.#children.get(child);
    return childNode ? childNode._matchFrom(parts, 0) : [];
  }

  /**
   * Matches a key against the trie
   * @param key The key to match
   * @returns Array of matched values
   */
  match(key: string): T[] {
    const parts = key.split(this.separator);
    if (parts.length > 0 && parts[0]?.charAt(0) === this.reservedPrefix) {
      return this._matchPrefix(parts);
    }
    return this._matchFrom(parts, 0);
  }

  /**
   * Internal method to match reserved prefix keys
   * @param parts Parts of the key to match
   * @returns Array of matched values
   */
  private _matchPrefix(parts: Parts): Array<T> {
    const first = parts[0];
    if (first === undefined) return [];

    // Direct lookup on the reserved topic node without evaluating top-level + or #
    const childNode = this.#children.get(first);
    return childNode ? childNode._matchFrom(parts, 1) : [];
  }

  /**
   * Internal method to match keys with wildcard support without allocating
   * remaining-part arrays or concatenating intermediate result arrays.
   * @param parts Parts of the key to match
   * @param startIndex Index of the first remaining key part
   * @returns Array of matched values
   */
  private _matchFrom(parts: Parts, startIndex: number): Array<T> {
    const results: Array<T> = [];
    const pendingNodes: Trie<T>[] = [this];
    const pendingIndexes: number[] = [startIndex];

    while (pendingNodes.length > 0) {
      const node = pendingNodes.pop()!;
      const index = pendingIndexes.pop()!;

      // Check if there is a multi-level wildcard ('#') at this level.
      const subtreeNode = node.#children.get(node.wildcardSubtree);
      if (subtreeNode) {
        const subtreeValues = subtreeNode.#value;
        for (let i = 0; i < subtreeValues.length; i++) {
          results.push(subtreeValues[i]!);
        }
      }

      // Reached the end of the topic: include exact values at this node.
      if (index === parts.length) {
        const exactValues = node.#value;
        for (let i = 0; i < exactValues.length; i++) {
          results.push(exactValues[i]!);
        }
        continue;
      }

      const first = parts[index];
      if (first === undefined) continue;

      const exactNode = node.#children.get(first);
      if (exactNode) {
        pendingNodes.push(exactNode);
        pendingIndexes.push(index + 1);
      }

      const singleNode = node.#children.get(node.wildcardOne);
      if (singleNode) {
        pendingNodes.push(singleNode);
        pendingIndexes.push(index + 1);
      }
    }

    return results;
  }

  /**
   * Adds a value to the trie at the specified key
   * @param key The key to add the value at
   * @param value The value to add
   */
  add(key: string, value: T): void {
    return this._add(key.split(this.separator), value);
  }

  /**
   * Internal method to iteratively add a value
   * @param parts Parts of the key to add at
   * @param value The value to add
   */
  private _add(parts: Parts, value: T): void {
     let children = this.#children;
     let target: Trie<T> | undefined;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part === undefined) continue;

       let child = children.get(part);
      if (!child) {
         child = new Trie<T>(this.looseCompare);
         children.set(part, child);
      }
       target = child;
       children = child.#children;
     }
     if (target) {
       target.#value = target.#value.concat(value);
     } else {
       this.#value = this.#value.concat(value);
    }
  }

  /**
   * Removes a value from the trie at the specified key
   * @param key The key to remove the value from
   * @param value The value (or partial object) to remove
   */
  remove(key: string, value: Partial<T> | T): void {
    return this._remove(key.split(this.separator), value);
  }

  /**
   * Internal method to iteratively remove a value
   * @param parts Parts of the key to remove from
   * @param value The value to remove
   */
  private _remove(parts: Parts, value: Partial<T> | T): void {
    const nodes: Trie<T>[] = [this];
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part === undefined) return;

      const node = nodes[nodes.length - 1]!.#children.get(part);
      if (!node) return;
      nodes.push(node);
    }

    const target = nodes[nodes.length - 1]!;
    target.#value = target.#value.filter(target.filter(value));

    for (let i = parts.length - 1; i >= 0; i--) {
      const parent = nodes[i]!;
      const part = parts[i];
      if (part === undefined) continue;

      const child = parent.#children.get(part);
      if (
        child && child.#value.length === 0 && child.#children.size === 0
      ) {
        parent.#children.delete(part);
      }
    }
  }

  /**
   * Creates a filter function for removing values
   * Supports partial object matching when looseCompare is enabled or when matching objects.
   * @param value The value (or partial value) to filter against
   * @returns Filter function (returns true to KEEP the item, false to REMOVE it)
   */
  private filter(value: Partial<T> | T): (item: T) => boolean {
    if (typeof value === "object" && value !== null) {
      return (item) => {
        if (typeof item !== "object" || item === null) {
          return true; // Keep if the stored item isn't an object but we are filtering by one
        }

        // Check if every key-value pair in our filter object matches the stored item
        for (const key in value) {
          if (Object.prototype.hasOwnProperty.call(value, key)) {
            // If the stored item has a different value (or doesn't have the key), it's not a match
            if (item[key] !== value[key]) {
              return true; // Keep the item (no match)
            }
          }
        }
        return false; // Remove the item (it matches all criteria in the partial object)
      };
    }

    // Fallback for primitives
    return (item) => item !== value;
  }
}
