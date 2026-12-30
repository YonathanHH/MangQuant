#[path = "../src/research.rs"]
mod research;
fn main() {
    std::fs::write("public/demo.csv", research::demo()).unwrap();
}
