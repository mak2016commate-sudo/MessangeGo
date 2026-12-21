// swift-tools-version: 5.9
// Подпись .ipa на iPhone сертификатом человека: zsign (MIT, Vendor/zsign — его скачивает сборка) + ZIPFoundation (MIT)
import PackageDescription

let package = Package(
    name: "HubSign",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "HubSign", targets: ["HubSign"])
    ],
    dependencies: [
        .package(path: "../Vendor/zsign"),
        .package(url: "https://github.com/weichsel/ZIPFoundation", from: "0.9.19")
    ],
    targets: [
        .target(
            name: "HubSign",
            dependencies: [
                .product(name: "Zsign", package: "zsign"),
                .product(name: "ZIPFoundation", package: "ZIPFoundation")
            ]
        )
    ]
)
